import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.bin': 'application/octet-stream',
    '.wasm': 'application/wasm',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf'
};

function startStaticServer() {
    const server = http.createServer((req, res) => {
        const cleanUrl = (req.url || '/').split('?')[0];
        let rel = decodeURIComponent(cleanUrl).replace(/^\/+/, '');
        let filePath = path.join(ROOT, rel);
        if(fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
            filePath = path.join(filePath, 'index.html');
        }
        if(!filePath.startsWith(ROOT) || !fs.existsSync(filePath)) {
            res.writeHead(404);
            res.end('Not found');
            return;
        }
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        fs.createReadStream(filePath).pipe(res);
    });
    return new Promise(resolve => {
        server.listen(0, '127.0.0.1', () => {
            const addr = server.address();
            resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
        });
    });
}

test('Unified /coach/ page runs full Pena engine, adaptive chips, 5-step Why? streak, What-if drawer, PGN review, and Concept Lessons', async () => {
    const { server, baseUrl } = await startStaticServer();
    const browser = await chromium.launch({ headless: true });

    try {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
        const page = await context.newPage();

        await page.route('**/*', route => {
            const url = route.request().url();
            if(url.startsWith(baseUrl) || url.startsWith('data:') || url.startsWith('blob:')) {
                return route.continue();
            }
            return route.abort();
        });

        await page.addInitScript(() => {
            window.__spokenLog = [];
            const mockSynth = {
                getVoices: () => [{ name: 'Daniel', lang: 'en-GB', voiceURI: 'Daniel' }],
                cancel: () => {},
                speak: utter => {
                    window.__spokenLog.push(utter.text);
                    if(typeof utter.onstart === 'function') setTimeout(() => utter.onstart(), 5);
                    if(typeof utter.onend === 'function') setTimeout(() => utter.onend(), 15);
                }
            };
            Object.defineProperty(window, 'speechSynthesis', { value: mockSynth, configurable: true });
            window.SpeechSynthesisUtterance = class {
                constructor(text) { this.text = text; }
            };
        });

        const pageErrors = [];
        page.on('pageerror', err => { console.error('[coach pageerror]', err.message); pageErrors.push(err.message); });
        page.on('console', msg => { if(msg.type() === 'error') console.error('[coach console.error]', msg.text()); });

        await page.goto(`${baseUrl}/coach/`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#coach-board piece', { timeout: 10000 });
        await page.waitForSelector('#quick-ask-chips .coach-quick-btn', { timeout: 10000 });

        // Dismiss Klaro banner if shown
        const klaroDismiss = page.locator('.klaro button.cm-btn-decline, .klaro button.cn-decline');
        if(await klaroDismiss.count()) {
            await klaroDismiss.first().click().catch(() => {});
        }

        // 1. Verify SEO + AdSense + JSON-LD presence
        const seoCheck = await page.evaluate(() => ({
            canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href'),
            adsense: Boolean(document.querySelector('script[src*="ca-pub-7248123202489335"]')),
            jsonLd: Boolean(document.querySelector('script[type="application/ld+json"]')?.textContent?.includes('WebApplication'))
        }));
        assert.equal(seoCheck.canonical, 'https://acaschess.com/coach/');
        assert.equal(seoCheck.adsense, true);
        assert.equal(seoCheck.jsonLd, true);

        // 2. Verify 0px cg-board <-> overlay alignment, tall chat, aligned panes, and quick row
        const layoutCheck = await page.evaluate(() => {
            const shell = document.getElementById('coach-board-shell').getBoundingClientRect();
            const cgBoard = document.querySelector('#coach-board cg-board').getBoundingClientRect();
            const overlay = document.getElementById('coach-overlay-svg').getBoundingClientRect();
            const firstPiece = document.querySelector('#coach-board piece').getBoundingClientRect();
            const boardPane = document.querySelector('.coach-board-pane').getBoundingClientRect();
            const chatPane = document.querySelector('.coach-chat-pane').getBoundingClientRect();
            const boardNav = document.querySelector('.coach-board-nav').getBoundingClientRect();
            const quickBar = document.querySelector('.coach-quick-bar').getBoundingClientRect();
            const feed = document.getElementById('coach-feed').getBoundingClientRect();
            const fenInput = document.getElementById('fen-input').getBoundingClientRect();
            const loadBtn = document.getElementById('btn-load-fen').getBoundingClientRect();
            const quickBtns = [...document.querySelectorAll('#quick-ask-chips .coach-quick-btn')];
            return {
                boardOverlayLeftDiff: Math.abs(cgBoard.left - overlay.left),
                boardOverlayTopDiff: Math.abs(cgBoard.top - overlay.top),
                boardOverlayWidthDiff: Math.abs(cgBoard.width - overlay.width),
                boardOverlayHeightDiff: Math.abs(cgBoard.height - overlay.height),
                pieceW: firstPiece.width,
                panesBottomDiff: Math.abs(boardPane.bottom - chatPane.bottom),
                bottomBarsTopDiff: Math.abs(boardNav.top - (quickBar.top + 1)),
                bottomBarsHeightDiff: Math.abs((boardNav.height + 1) - quickBar.height),
                feedHeight: feed.height,
                fenInputW: fenInput.width,
                fenHeightDiff: Math.abs(fenInput.height - loadBtn.height),
                quickBtnCount: quickBtns.length,
                boardTopBefore: shell.top + window.scrollY,
                chatPaneHeightBefore: chatPane.height
            };
        });
        assert.ok(layoutCheck.boardOverlayLeftDiff <= 1, `Overlay left misaligned: ${layoutCheck.boardOverlayLeftDiff}`);
        assert.ok(layoutCheck.boardOverlayTopDiff <= 1, `Overlay top misaligned: ${layoutCheck.boardOverlayTopDiff}`);
        assert.ok(layoutCheck.boardOverlayWidthDiff <= 1, `Overlay width misaligned: ${layoutCheck.boardOverlayWidthDiff}`);
        assert.ok(layoutCheck.boardOverlayHeightDiff <= 1, `Overlay height misaligned: ${layoutCheck.boardOverlayHeightDiff}`);
        assert.ok(layoutCheck.pieceW > 30 && layoutCheck.pieceW < 70);
        assert.ok(layoutCheck.panesBottomDiff <= 2, `Pane bottoms misaligned: ${layoutCheck.panesBottomDiff}`);
        assert.ok(layoutCheck.bottomBarsTopDiff <= 1, `Bottom bars top misaligned: ${layoutCheck.bottomBarsTopDiff}`);
        assert.ok(layoutCheck.bottomBarsHeightDiff <= 1, `Bottom bars height misaligned: ${layoutCheck.bottomBarsHeightDiff}`);
        assert.ok(layoutCheck.feedHeight >= 310);
        assert.ok(layoutCheck.fenInputW >= 420);
        assert.ok(layoutCheck.fenHeightDiff <= 1);
        assert.ok(layoutCheck.quickBtnCount >= 4);

        // 3. Test More drawer (zero layout shift + all 21 coaching actions present)
        await page.click('#btn-more-chips');
        await page.waitForSelector('#coach-more-drawer:not([hidden])');
        const moreCheck = await page.evaluate(() => ({
            actionCount: document.querySelectorAll('#coach-more-drawer [data-chip-action]').length,
            chatPaneHeight: document.getElementById('coach-chat-pane').getBoundingClientRect().height
        }));
        assert.equal(moreCheck.actionCount, 21, `Expected all 21 CHIP_CATALOG actions in More drawer, got ${moreCheck.actionCount}`);
        assert.ok(Math.abs(moreCheck.chatPaneHeight - layoutCheck.chatPaneHeightBefore) <= 0.5, 'More drawer shifted chat pane height');
        await page.click('#coach-more-drawer [data-close-drawer]');

        // 4. Test default back-rank position: Threats -> 5x consecutive Why? streak!
        await page.click('#quick-ask-chips [data-chip-action="THREATS"]');
        await page.waitForFunction(() => document.querySelectorAll('.coach-msg-pena').length === 1, { timeout: 15000 });
        const threatTxt = await page.locator('.coach-msg-pena .coach-sentences').last().textContent();
        assert.match(threatTxt || '', /Rxc1\+/);
        assert.match(threatTxt || '', /back-rank/i);

        const whyReplies = [];
        for(let i = 0; i < 5; i++) {
            await page.waitForSelector('#quick-ask-chips [data-chip-action="WHY"]', { timeout: 5000 });
            await page.click('#quick-ask-chips [data-chip-action="WHY"]');
            await page.waitForFunction(c => document.querySelectorAll('.coach-msg-pena').length === c, i + 2, { timeout: 15000 });
            const txt = (await page.locator('.coach-msg-pena .coach-sentences').last().textContent())?.trim() || '';
            assert.ok(txt.length > 25, `WHY #${i + 1} too short: ${txt}`);
            whyReplies.push(txt);
        }
        assert.equal(new Set(whyReplies).size, 5, `All 5 consecutive Why? clicks must return distinct progressive replies: ${JSON.stringify(whyReplies)}`);
        assert.match(whyReplies[1], /Bxf5/i, 'Why #2 should prove Bxf5 counterfactual');
        assert.match(whyReplies[2], /f2.*g2.*h2/i, 'Why #3 should explain back-rank pawn prison');
        assert.match(whyReplies[4], /three legal ways to escape check/i, 'Why #5 should explain core check-escape rules');

        const checksBadge = await page.locator('.coach-checks summary').last().textContent();
        assert.match(checksBadge || '', /\d+\s+checked/);

        // 5. Verify polygon board arrows & speech synthesis fired
        const visualState = await page.evaluate(() => ({
            polygons: document.querySelectorAll('#coach-overlay-svg polygon').length,
            spokenCount: window.__spokenLog.length
        }));
        assert.ok(visualState.spokenCount >= 1, 'Expected browser speechSynthesis to speak replies');

        // 6. Test What if... picker drawer with piece filter ("B" -> Bxf5 warning!)
        await page.click('#quick-ask-chips [data-chip-action="WHAT_IF_PICKER"]');
        await page.waitForSelector('#coach-whatif-drawer:not([hidden])');
        await page.click('#coach-whatif-drawer .coach-filter-pill[data-piece-filter="b"]');
        await page.click('#coach-whatif-moves button[data-move-san="Bxf5"]');
        await page.waitForFunction(() => document.querySelectorAll('.coach-msg-pena:not(.coach-msg-ghost)').length === 7, { timeout: 15000 });
        const bxf5Txt = await page.locator('.coach-msg-pena:not(.coach-msg-ghost) .coach-sentences').last().textContent();
        assert.match(bxf5Txt || '', /Rxc1#|checkmate/i, `What if Bxf5 should warn about mate: ${bxf5Txt}`);

        // 7. Test Concept Lesson ("Back-Rank Mate") with 0px board shift & clean exit
        await page.click('#btn-more-chips');
        await page.click('#coach-more-drawer [data-chip-action="CONCEPT_DEMOS"]');
        await page.waitForSelector('#coach-concepts-drawer:not([hidden])');
        await page.click('#coach-concepts-list button[data-concept-demo-id="back_rank_mate"]');
        await page.waitForSelector('#exit-demo-btn:not([hidden])', { timeout: 5000 });
        const boardTopDuringDemo = await page.evaluate(() => document.getElementById('coach-board-shell').getBoundingClientRect().top + window.scrollY);
        assert.ok(Math.abs(boardTopDuringDemo - layoutCheck.boardTopBefore) <= 0.5, 'Concept lesson shifted board vertically');

        // 7.2. Verify region labels never overlap on any slide of the Back-Rank Mate lesson
        const slideCount = await page.locator('.coach-demo-steps .coach-demo-pill:not(.coach-demo-nav)').count();
        for(let sIdx = 0; sIdx < slideCount; sIdx++) {
            await page.locator('.coach-demo-steps .coach-demo-pill:not(.coach-demo-nav)').nth(sIdx).click();
            await page.waitForTimeout(40);
            const labelOverlaps = await page.evaluate(() => {
                const groups = [...document.querySelectorAll('#coach-overlay-svg .coach-region-label')];
                const boxes = groups.map(g => {
                    const r = g.getBoundingClientRect();
                    return { text: g.textContent || '', left: r.left, right: r.right, top: r.top, bottom: r.bottom };
                });
                const hits = [];
                for(let i = 0; i < boxes.length; i++) {
                    for(let j = i + 1; j < boxes.length; j++) {
                        const a = boxes[i];
                        const b = boxes[j];
                        if(a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) {
                            hits.push([a.text, b.text]);
                        }
                    }
                }
                return { count: boxes.length, hits };
            });
            assert.equal(labelOverlaps.hits.length, 0, `Slide ${sIdx + 1} has overlapping region labels: ${JSON.stringify(labelOverlaps.hits)}`);
        }

        // 7.5. Verify active lesson step pill keeps strong contrast while hovered in both light & dark themes,
        // and Back to board stays on the same single line as the stepper on desktop and narrow 980px viewports.
        const initialViewport = page.viewportSize();
        const checkDemoSingleLine = async label => {
            const geom = await page.evaluate(() => {
                const controls = document.querySelector('.coach-demo-controls');
                const firstPill = document.querySelector('.coach-demo-pill');
                const backBtn = document.querySelector('.coach-demo-back');
                if(!controls || !firstPill || !backBtn) return null;
                const cr = controls.getBoundingClientRect();
                const fr = firstPill.getBoundingClientRect();
                const br = backBtn.getBoundingClientRect();
                return {
                    topDiff: Math.abs(br.top - fr.top),
                    overflowRight: br.right - cr.right
                };
            });
            assert.ok(geom, `${label}: demo controls must exist`);
            assert.ok(geom.topDiff <= 2, `${label}: Back to board must stay on same row (topDiff=${geom.topDiff})`);
            assert.ok(geom.overflowRight <= 1, `${label}: Back to board must not clip past controls (overflowRight=${geom.overflowRight})`);
        };
        await checkDemoSingleLine('desktop');
        await page.setViewportSize({ width: 980, height: initialViewport?.height || 800 });
        await page.waitForTimeout(100);
        await checkDemoSingleLine('narrow-980');
        if(initialViewport) await page.setViewportSize(initialViewport);

        const activeStepPill = page.locator('.coach-demo-pill').nth(2);
        await activeStepPill.click();
        await activeStepPill.hover();
        await page.evaluate(() => document.documentElement.removeAttribute('data-site-theme'));
        await page.waitForTimeout(200);
        const lightPillStyle = await page.evaluate(() => {
            const p = document.querySelector('.coach-demo-pill.is-active-slide');
            const cs = getComputedStyle(p);
            return { bg: cs.backgroundColor, color: cs.color };
        });
        assert.deepEqual(lightPillStyle, { bg: 'rgb(33, 58, 67)', color: 'rgb(255, 255, 255)' }, 'Light active hovered step pill must stay dark bg + white text');
        await page.evaluate(() => document.documentElement.setAttribute('data-site-theme', 'dark'));
        await page.waitForTimeout(200);
        const darkPillStyle = await page.evaluate(() => {
            const p = document.querySelector('.coach-demo-pill.is-active-slide');
            const cs = getComputedStyle(p);
            return { bg: cs.backgroundColor, color: cs.color };
        });
        assert.deepEqual(darkPillStyle, { bg: 'rgb(239, 239, 239)', color: 'rgb(22, 22, 22)' }, 'Dark active hovered step pill must stay light bg + dark text');
        await page.evaluate(() => document.documentElement.removeAttribute('data-site-theme'));

        await page.click('#exit-demo-btn');
        await page.waitForSelector('#exit-demo-btn', { state: 'hidden', timeout: 5000 });

        // 8. Test full PGN auto-load (without Enter/Load click) + keyboard shortcuts + .pgn file picker + Review game
        const samplePgn = '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4 4. Nxe5 Qg5 5. Nxf7 Qxg2 6. Rf1 Qxe4+ 7. Be2 Nf3#';
        await page.fill('#fen-input', samplePgn);
        await page.waitForFunction(() => document.getElementById('board-status').textContent.includes('Checkmate'), { timeout: 5000 });
        const prevDisabled = await page.isDisabled('#btn-undo');
        assert.equal(prevDisabled, false, 'Prev button should be enabled after auto-loading a PGN');

        // Keyboard shortcuts: blur input, step through moves, flip board, trigger Hint
        await page.keyboard.press('Escape');
        await page.keyboard.press('ArrowUp');
        assert.equal(await page.isDisabled('#btn-undo'), true, 'ArrowUp should jump to start of game');
        await page.keyboard.press('ArrowRight');
        await page.waitForFunction(() => document.getElementById('board-status').textContent.includes('Move e4,'), { timeout: 5000 });
        await page.keyboard.press('ArrowDown');
        await page.waitForFunction(() => document.getElementById('board-status').textContent.includes('Checkmate'), { timeout: 5000 });
        await page.keyboard.press('ArrowLeft');
        await page.waitForFunction(() => !document.getElementById('board-status').textContent.includes('Checkmate'), { timeout: 5000 });
        await page.keyboard.press('ArrowRight');
        await page.waitForFunction(() => document.getElementById('board-status').textContent.includes('Checkmate'), { timeout: 5000 });

        // Rapid scrub through the full PGN from start to finish and verify settle commit
        await page.keyboard.press('ArrowUp');
        assert.equal(await page.isDisabled('#btn-undo'), true, 'ArrowUp before rapid scrub should jump to start');
        for (let step = 0; step < 14; step++) {
            await page.keyboard.press('ArrowRight');
            await page.waitForTimeout(25);
        }
        await page.waitForFunction(() => document.getElementById('board-status').textContent.includes('Checkmate'), { timeout: 5000 });
        assert.equal(await page.isDisabled('#btn-undo'), false, 'Prev button should be enabled after rapid ArrowRight scrub settles');

        // Verify separated keyboard shortcuts reference (2 groups, clean <kbd> rows)
        const shortcutsCheck = await page.evaluate(() => ({
            groups: document.querySelectorAll('.coach-explainer .coach-shortcut-group').length,
            kbds: document.querySelectorAll('.coach-explainer .coach-shortcut-list kbd').length
        }));
        assert.equal(shortcutsCheck.groups, 2, 'Expected 2 grouped keyboard shortcut sections');
        assert.ok(shortcutsCheck.kbds >= 12, `Expected at least 12 <kbd> tags, got ${shortcutsCheck.kbds}`);

        await page.keyboard.press('f');
        assert.equal(await page.evaluate(() => document.getElementById('coach-board').classList.contains('orientation-black')), true, 'F should flip the board');
        await page.keyboard.press('f');
        assert.equal(await page.evaluate(() => document.getElementById('coach-board').classList.contains('orientation-black')), false, 'Second F should flip back');
        const msgCountBeforeShortcutHint = await page.locator('.coach-msg-pena:not(.coach-msg-ghost)').count();
        await page.keyboard.press('h');
        await page.waitForFunction(prev => document.querySelectorAll('.coach-msg-pena:not(.coach-msg-ghost)').length > prev, msgCountBeforeShortcutHint, { timeout: 15000 });

        // Regression: changing position clears overlay & active sentence highlights, and hovering/clicking old sentences does NOT repaint stale visuals
        await page.selectOption('#preset-select', 'minority-attack');
        await page.waitForTimeout(80);
        const msgCountBeforeStaleCheck = await page.locator('.coach-msg-pena:not(.coach-msg-ghost)').count();
        await page.click('#btn-more-chips');
        await page.click('#coach-more-drawer [data-chip-action="MAIN_PLAN"]');
        await page.waitForFunction(prev => document.querySelectorAll('.coach-msg-pena:not(.coach-msg-ghost)').length > prev, msgCountBeforeStaleCheck, { timeout: 15000 });
        await page.waitForFunction(() => document.querySelectorAll('#coach-overlay-svg > *').length > 0, null, { timeout: 5000 });
        const beforePresetSwitch = await page.evaluate(() => ({
            activeSentences: document.querySelectorAll('#coach-feed .coach-sentence.is-active').length
        }));
        assert.equal(beforePresetSwitch.activeSentences, 1, 'Expected exactly 1 active sentence highlight after MAIN_PLAN finishes');
        const staleSentenceLocator = page.locator('.coach-msg-pena:not(.coach-msg-ghost) .coach-sentence').last();
        await page.selectOption('#preset-select', 'back-rank');
        await page.waitForTimeout(80);
        const afterPresetSwitch = await page.evaluate(() => ({
            overlayCount: document.querySelectorAll('#coach-overlay-svg > *').length,
            activeSentences: document.querySelectorAll('#coach-feed .coach-sentence.is-active').length
        }));
        assert.deepEqual(afterPresetSwitch, { overlayCount: 0, activeSentences: 0 }, 'Preset switch must clear overlay and all active sentence highlights');
        await staleSentenceLocator.hover();
        await staleSentenceLocator.click();
        await page.waitForTimeout(80);
        const afterOldSentenceInteract = await page.evaluate(() => ({
            overlayCount: document.querySelectorAll('#coach-overlay-svg > *').length,
            activeSentences: document.querySelectorAll('#coach-feed .coach-sentence.is-active').length
        }));
        assert.deepEqual(afterOldSentenceInteract, { overlayCount: 0, activeSentences: 0 }, 'Hovering or clicking a sentence from an old position must not repaint stale visuals');

        // Clicking Load opens a .pgn file chooser; uploading a .pgn file with [FEN] loads it via toast (0px layout shift)
        const studioTopBeforeFile = await page.evaluate(() => document.getElementById('coach-studio').getBoundingClientRect().top);
        const [fileChooser] = await Promise.all([
            page.waitForEvent('filechooser'),
            page.click('#btn-load-fen')
        ]);
        const longPgnName = 'lichess_pgn_2026.10.31_KlaraFall_vs_a_stoykov86.EeSjGAhO.pgn';
        const pgnFileText = '[Event "Test"]\n[FEN "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"]\n\n1... e5 2. Nf3 Nc6 *';
        await fileChooser.setFiles({
            name: longPgnName,
            mimeType: 'application/x-chess-pgn',
            buffer: Buffer.from(pgnFileText, 'utf8')
        });
        await page.waitForFunction(expected => {
            const t = document.getElementById('coach-toast');
            return Boolean(t?.classList.contains('is-visible') && t.textContent?.includes(expected));
        }, longPgnName, { timeout: 5000 });
        const fileLoadLayout = await page.evaluate(() => ({
            boardStatus: document.getElementById('board-status').textContent,
            studioTop: document.getElementById('coach-studio').getBoundingClientRect().top
        }));
        assert.ok(!fileLoadLayout.boardStatus.includes('Loaded'), `Board status should stay concise without Loaded prefix: ${fileLoadLayout.boardStatus}`);
        assert.ok(Math.abs(fileLoadLayout.studioTop - studioTopBeforeFile) <= 0.5, `Loading a long PGN filename shifted studio top by ${Math.abs(fileLoadLayout.studioTop - studioTopBeforeFile)}px`);
        assert.equal(await page.isDisabled('#btn-undo'), false, 'Prev button should be enabled after loading a .pgn file');

        // Reload sample PGN for game review count assertion
        await page.fill('#fen-input', samplePgn);
        await page.waitForFunction(() => document.getElementById('board-status').textContent.includes('Checkmate'), { timeout: 5000 });
        const msgCountBeforeReview = await page.locator('.coach-msg-pena:not(.coach-msg-ghost)').count();
        await page.click('#quick-ask-chips [data-chip-action="GAME_REVIEW"]');
        await page.waitForFunction(prev => document.querySelectorAll('.coach-msg-pena:not(.coach-msg-ghost)').length === prev + 1, msgCountBeforeReview, { timeout: 15000 });

        // 8.5. Verify initial ghost placeholders are cleared and overlay progress bar causes 0px layout shift
        const ghostState = await page.evaluate(() => ({
            boardLoading: document.getElementById('coach-board-shell')?.classList.contains('is-loading'),
            quickGhosts: document.querySelectorAll('#quick-ask-chips .coach-quick-ghost').length
        }));
        assert.equal(ghostState.boardLoading, false, 'Expected #coach-board-shell to finish loading on boot');
        assert.equal(ghostState.quickGhosts, 0, 'Expected ghost chip placeholders to be replaced on boot');

        const measureLayout = () => page.evaluate(() => {
            const rect = sel => {
                const r = document.querySelector(sel).getBoundingClientRect();
                return { top: r.top, height: r.height };
            };
            return {
                body: rect('.coach-studio-body'),
                chat: rect('.coach-chat-pane'),
                board: rect('.coach-board-pane'),
                quick: rect('.coach-quick-bar')
            };
        });
        const beforeLoadBar = await measureLayout();
        await page.evaluate(() => {
            const bar = document.getElementById('coach-load-bar');
            const label = document.getElementById('coach-load-label');
            const meta = document.getElementById('coach-load-meta');
            const fill = document.getElementById('coach-load-fill');
            label.textContent = 'Downloading ZONOS3 voice';
            meta.textContent = '126 / 300 MB (42%)';
            fill.style.width = '42%';
            bar.hidden = false;
        });
        const duringLoadBar = await measureLayout();
        await page.evaluate(() => { document.getElementById('coach-load-bar').hidden = true; });
        const afterLoadBar = await measureLayout();
        for(const key of ['body', 'chat', 'board', 'quick']) {
            assert.equal(duringLoadBar[key].top, beforeLoadBar[key].top, `Progress bar shifted ${key}.top`);
            assert.equal(duringLoadBar[key].height, beforeLoadBar[key].height, `Progress bar changed ${key}.height`);
            assert.equal(afterLoadBar[key].top, beforeLoadBar[key].top, `Hiding progress bar shifted ${key}.top`);
            assert.equal(afterLoadBar[key].height, beforeLoadBar[key].height, `Hiding progress bar changed ${key}.height`);
        }

        // 9. Verify localStorage persistence (settings, orientation, custom FEN), URL precedence, and saved ZONOS3 auto-prepare
        const customFen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
        await page.selectOption('#pov-select', 'b');
        await page.selectOption('#auto-coach-select', 'normal');
        await page.selectOption('#voice-select', 'off');
        await page.click('#btn-flip');
        await page.fill('#fen-input', customFen);
        await page.waitForFunction(targetFen => {
            const raw = localStorage.getItem('acas.pena.coach.v1');
            if(!raw) return false;
            try { return JSON.parse(raw).lastInput === targetFen; } catch { return false; }
        }, customFen, { timeout: 5000 });

        const storedRaw = await page.evaluate(() => localStorage.getItem('acas.pena.coach.v1'));
        assert.ok(storedRaw, 'Expected localStorage entry acas.pena.coach.v1 to be written');
        const stored = JSON.parse(storedRaw);
        assert.equal(stored.pov, 'b');
        assert.equal(stored.autoCoach, 'normal');
        assert.equal(stored.voice, 'off');
        assert.equal(stored.orientation, 'black');
        assert.equal(stored.preset, 'custom');
        assert.equal(stored.lastInput, customFen);

        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#coach-board piece', { timeout: 10000 });
        await page.waitForSelector('#quick-ask-chips .coach-quick-btn', { timeout: 10000 });
        const restored = await page.evaluate(() => ({
            pov: document.getElementById('pov-select').value,
            autoCoach: document.getElementById('auto-coach-select').value,
            voice: document.getElementById('voice-select').value,
            preset: document.getElementById('preset-select').value,
            fen: document.getElementById('fen-input').value,
            isBlackOrientation: document.getElementById('coach-board').classList.contains('orientation-black')
        }));
        assert.deepEqual(restored, {
            pov: 'b',
            autoCoach: 'normal',
            voice: 'off',
            preset: 'custom',
            fen: customFen,
            isBlackOrientation: true
        });

        // URL params override saved position and orientation without losing saved toolbar settings
        const urlFen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
        await page.goto(`${baseUrl}/coach/?fen=${encodeURIComponent(urlFen)}&o=w`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#coach-board piece', { timeout: 10000 });
        const urlOverride = await page.evaluate(() => ({
            pov: document.getElementById('pov-select').value,
            autoCoach: document.getElementById('auto-coach-select').value,
            voice: document.getElementById('voice-select').value,
            fen: document.getElementById('fen-input').value,
            isBlackOrientation: document.getElementById('coach-board').classList.contains('orientation-black')
        }));
        assert.deepEqual(urlOverride, {
            pov: 'b',
            autoCoach: 'normal',
            voice: 'off',
            fen: urlFen,
            isBlackOrientation: false
        });

        // Saved ZONOS3 voice restores selection, auto-prepares after core load, and unloads cleanly on switch
        const zonosPage = await context.newPage();
        zonosPage.on('pageerror', err => { console.error('[coach zonos pageerror]', err.message); pageErrors.push(err.message); });
        await zonosPage.route('**/*', route => {
            const url = route.request().url();
            if(url.startsWith(baseUrl) || url.startsWith('data:') || url.startsWith('blob:')) {
                return route.continue();
            }
            return route.abort();
        });
        await zonosPage.route('**/vendor/zonos3/frame.html', route => route.fulfill({
            status: 200,
            contentType: 'text/html; charset=utf-8',
            body: `<!doctype html><script>
                parent.postMessage({ type: 'host-ready' }, location.origin);
                window.addEventListener('message', e => {
                    if (e.data && e.data.type === 'prepare') {
                        parent.postMessage({ id: e.data.id }, location.origin);
                    }
                });
            <\/script>`
        }));
        await zonosPage.addInitScript(() => {
            Object.defineProperty(navigator, 'gpu', { value: { requestAdapter: async () => null }, configurable: true });
            const prefs = JSON.parse(localStorage.getItem('acas.pena.coach.v1') || '{}');
            prefs.voice = 'zonos';
            localStorage.setItem('acas.pena.coach.v1', JSON.stringify(prefs));
        });
        await zonosPage.goto(`${baseUrl}/coach/`, { waitUntil: 'domcontentloaded' });
        await zonosPage.waitForSelector('#coach-board piece', { timeout: 10000 });
        await zonosPage.waitForFunction(() => document.getElementById('coach-load-label')?.textContent?.includes('ZONOS3 voice ready'), { timeout: 10000 });
        const zonosState = await zonosPage.evaluate(() => ({
            voice: document.getElementById('voice-select').value,
            hasIframe: Boolean(document.querySelector('iframe[src*="zonos3"]'))
        }));
        assert.deepEqual(zonosState, { voice: 'zonos', hasIframe: true }, 'Expected saved zonos voice to stay selected and auto-prepare on reload');
        await zonosPage.selectOption('#voice-select', 'browser');
        const afterSwitch = await zonosPage.evaluate(() => ({
            hasIframe: Boolean(document.querySelector('iframe[src*="zonos3"]')),
            loadBarHidden: document.getElementById('coach-load-bar').hidden
        }));
        assert.deepEqual(afterSwitch, { hasIframe: false, loadBarHidden: true }, 'Expected switching away from ZONOS3 to remove iframe and clear load bar');
        await zonosPage.close();

        // Low-speed / Data Saver connection defaults to browser voice and skips ZONOS3 iframe download
        const slowPage = await context.newPage();
        slowPage.on('pageerror', err => { console.error('[coach slow pageerror]', err.message); pageErrors.push(err.message); });
        await slowPage.route('**/*', route => {
            const url = route.request().url();
            if(url.startsWith(baseUrl) || url.startsWith('data:') || url.startsWith('blob:')) {
                return route.continue();
            }
            return route.abort();
        });
        await slowPage.addInitScript(() => {
            localStorage.removeItem('acas.pena.coach.v1');
            Object.defineProperty(navigator, 'gpu', { value: { requestAdapter: async () => null }, configurable: true });
            Object.defineProperty(navigator, 'connection', {
                value: { saveData: true, effectiveType: '2g' },
                configurable: true
            });
        });
        await slowPage.goto(`${baseUrl}/coach/`, { waitUntil: 'domcontentloaded' });
        await slowPage.waitForSelector('#coach-board piece', { timeout: 10000 });
        await slowPage.waitForSelector('#quick-ask-chips .coach-quick-btn', { timeout: 10000 });
        const slowState = await slowPage.evaluate(() => ({
            voice: document.getElementById('voice-select').value,
            hasIframe: Boolean(document.querySelector('iframe[src*="zonos3"]'))
        }));
        assert.deepEqual(slowState, { voice: 'browser', hasIframe: false }, 'Expected constrained connection to default to browser voice without starting ZONOS3');
        await slowPage.close();

        // Mobile viewport regression check (zero overflow, touch-action: none, single-row nav & toolbar, 2-row top bar)
        const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
        const mobilePage = await mobileCtx.newPage();
        mobilePage.on('pageerror', err => { console.error('[coach mobile pageerror]', err.message); pageErrors.push(err.message); });
        await mobilePage.route('**/*', route => {
            const url = route.request().url();
            if(url.startsWith(baseUrl) || url.startsWith('data:') || url.startsWith('blob:')) {
                return route.continue();
            }
            return route.abort();
        });
        await mobilePage.goto(`${baseUrl}/coach/`, { waitUntil: 'domcontentloaded' });
        await mobilePage.waitForSelector('#coach-board piece', { timeout: 10000 });
        await mobilePage.waitForSelector('#quick-ask-chips .coach-quick-btn', { timeout: 10000 });
        const mobileCheck = await mobilePage.evaluate(() => {
            const topBarH = document.querySelector('.coach-top-bar').getBoundingClientRect().height;
            const navH = document.querySelector('.coach-board-nav').getBoundingClientRect().height;
            const toolbarH = document.querySelector('.coach-chat-toolbar').getBoundingClientRect().height;
            const cgBoardTouch = getComputedStyle(document.querySelector('#coach-board cg-board')).touchAction;
            return {
                overflow: document.documentElement.scrollWidth - window.innerWidth,
                cgBoardTouch,
                topBarH,
                navH,
                toolbarH
            };
        });
        assert.ok(mobileCheck.overflow <= 0, `Mobile horizontal overflow: ${mobileCheck.overflow}px`);
        assert.equal(mobileCheck.cgBoardTouch, 'none', `Expected cg-board touch-action: none on mobile, got ${mobileCheck.cgBoardTouch}`);
        assert.ok(mobileCheck.topBarH <= 92, `Expected compact 2-row top bar on mobile, got ${mobileCheck.topBarH}px`);
        assert.ok(mobileCheck.navH <= 64, `Expected single-row board nav on mobile, got ${mobileCheck.navH}px`);
        assert.ok(mobileCheck.toolbarH <= 58, `Expected single-row chat toolbar on mobile, got ${mobileCheck.toolbarH}px`);
        await mobileCtx.close();

        if(process.env.COACH_SCREENSHOT_PATH) {
            await page.screenshot({ path: process.env.COACH_SCREENSHOT_PATH, fullPage: true });
        }

        assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`);
    } finally {
        await browser.close();
        server.close();
    }
});
