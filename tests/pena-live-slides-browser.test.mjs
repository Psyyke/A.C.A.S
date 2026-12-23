import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startServer } from './maia-elo/serve.mjs';

const FRIED_LIVER_FEN = 'r1bqkb1r/pppp1ppp/2n2n2/4p1N1/2B1P3/8/PPPP1PPP/RNBQK2R b KQkq - 5 4';
const AFTER_D5_FEN = 'r1bqkb1r/ppp2ppp/2n2n2/3pp1N1/2B1P3/8/PPPP1PPP/RNBQK2R w KQkq d6 0 5';
const SKEWER_SLIDE_0_FEN = '4q3/8/8/4k3/8/8/8/R6K w - - 0 1';
const SKEWER_SLIDE_1_FEN = '4q3/8/8/4k3/8/8/8/4R2K b - - 1 1';
const SKEWER_SLIDE_2_FEN = '4q3/8/8/3k4/8/8/8/4R2K w - - 2 2';

let server, url, browser;

before(async () => {
    ({ server, url } = await startServer({ outFile: process.platform === 'win32' ? 'NUL' : '/dev/null' }));
    browser = await chromium.launch();
});

after(async () => {
    await browser?.close();
    if(server) await new Promise(resolve => server.close(resolve));
});

test('Live Board Teaching 2.0: audio-lifetime sentence slides (>1400ms), interactive storyboard replay, and minimal-piece live Concept Demo', { timeout: 60000 }, async t => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    t.after(() => context.close());

    await context.routeWebSocket('ws://localhost:2800/', socket => socket.onMessage(() => {}));

    const pageErrors = [];
    const page = await context.newPage();
    page.on('pageerror', error => pageErrors.push(error.message || String(error)));

    await context.addInitScript(({ initialFen }) => {
        localStorage.setItem('selectedLanguage', 'us');
        localStorage.setItem('penaReadAloud', 'true');

        const cfg = {
            isTosAccepted: true,
            acasGhostWelcomePending: false,
            AcasConfig: {
                global: {
                    chessEngineProfile: 'default',
                    profiles: { default: {} },
                    penaEnabled: true,
                    penaMode: 'desktop',
                    penaCoaching: true,
                    penaTeacher: true,
                    penaFollowLine: true,
                    penaOnlyWhenAsked: true,
                    penaSpeech: 'browser',
                    penaSpeechRate: 1,
                    penaVisualDuration: 5
                }
            }
        };

        window.USERSCRIPT = {
            getValue: key => cfg[key],
            setValue: (key, value) => { cfg[key] = value; },
            deleteValue: key => { delete cfg[key]; },
            listValues: () => Object.keys(cfg),
            getInfo: () => ({ scriptHandler: 'Tampermonkey', script: { version: '2.6.1' } })
        };

        // Deterministic Web Speech API mock: each sentence lasts 2400ms (> old 1400ms flash timeout!).
        window.__speechLog = [];
        window.__speechDurationMs = 2400;
        let activeTimer = null;
        let activeUtterance = null;
        window.SpeechSynthesisUtterance = class MockUtterance {
            constructor(text) {
                this.text = text;
                this.lang = 'en-US';
                this.rate = 1;
                this.voice = null;
                this.onstart = null;
                this.onend = null;
                this.onerror = null;
                this.onboundary = null;
            }
        };
        Object.defineProperty(window, 'speechSynthesis', {
            configurable: true,
            value: {
                getVoices: () => [{ voiceURI: 'mock-en', name: 'Mock EN', lang: 'en-US' }],
                speak(utterance) {
                    if(activeTimer !== null) clearTimeout(activeTimer);
                    activeUtterance = utterance;
                    const entry = { text: utterance.text, startedAt: performance.now(), endedAt: null, cancelled: false };
                    window.__speechLog.push(entry);
                    queueMicrotask(() => {
                        if(activeUtterance !== utterance) return;
                        utterance.onstart?.();
                        activeTimer = setTimeout(() => {
                            activeTimer = null;
                            if(activeUtterance !== utterance) return;
                            activeUtterance = null;
                            entry.endedAt = performance.now();
                            utterance.onend?.();
                        }, window.__speechDurationMs);
                    });
                },
                cancel() {
                    if(activeTimer !== null) {
                        clearTimeout(activeTimer);
                        activeTimer = null;
                    }
                    if(activeUtterance) {
                        const cancelled = activeUtterance;
                        activeUtterance = null;
                        const last = window.__speechLog.at(-1);
                        if(last) last.cancelled = true;
                        cancelled.onend?.();
                    }
                }
            }
        });

        // Intercept ONLY Pena's app-worker.js so we can inject deterministic 2-sentence replies without downloading an LLM.
        const NativeWorker = window.Worker;
        window.__penaWorkerMessages = [];
        window.__nextPenaReply = 'Watch out, White threatens Nxf7 right now. Play d5 to block the c4 bishop immediately.';
        window.Worker = class InterceptedWorker {
            constructor(scriptURL, options) {
                const urlText = String(scriptURL || '');
                if(urlText.includes('app-worker.js')) {
                    this.isPenaMock = true;
                    this.onmessage = null;
                    this.onerror = null;
                    window.__penaMockWorker = this;
                    return;
                }
                return new NativeWorker(scriptURL, options);
            }
            postMessage(msg) {
                if(!this.isPenaMock) return;
                window.__penaWorkerMessages.push(msg);
                if(msg.type === 'initialize') {
                    setTimeout(() => {
                        this.onmessage?.({ data: { type: 'ready', canChat: false, model: 'mock-pena-slides' } });
                    }, 20);
                } else if(msg.type === 'explain') {
                    setTimeout(() => {
                        this.onmessage?.({
                            data: {
                                type: 'pena',
                                mode: 'converse',
                                chatId: msg.chatId,
                                phase: 'complete',
                                raw: window.__nextPenaReply
                            }
                        });
                    }, 20);
                }
            }
            terminate() {}
        };

        window.__initialTestFen = initialFen;
    }, { initialFen: FRIED_LIVER_FEN });

    await page.goto(`${url}/app/`);
    await page.locator('#acas-loading-screen').waitFor({ state: 'hidden', timeout: 20000 });

    // Mount a real ChessgroundX + UniversalBoardDrawer instance host so real SVG arrows & Concept Demo overlay boards render live!
    await page.evaluate(fen => {
        const host = document.createElement('div');
        host.id = 'pena-e2e-instance';
        host.style.cssText = 'position:fixed;left:24px;top:24px;width:360px;height:360px;z-index:20;';
        host.innerHTML = '<div class="chessboard-components" style="position:relative;width:360px;height:360px;"><div class="chessground-x" style="width:360px;height:360px;"></div></div>';
        document.body.appendChild(host);

        const boardElem = host.querySelector('.chessground-x');
        const cg = window.ChessgroundX(boardElem, {
            fen,
            orientation: 'black',
            dimensions: { width: 8, height: 8 },
            viewOnly: true
        });
        const drawer = new UniversalBoardDrawer(boardElem, {
            boardDimensions: [8, 8],
            orientation: 'b',
            parentElem: document.querySelector('#board-drawings') || document.body,
            zIndex: 500,
            prepend: true
        });

        const instance = {
            instanceID: 'e2e-live-board',
            domain: 'lichess.org',
            currentFen: fen,
            displayFen: fen,
            environmentSetupRun: true,
            instanceClosed: false,
            instanceElem: host,
            BoardDrawer: drawer,
            boardState: { fen, boardOrientation: 'b', playerColor: 'b' },
            gameStateHistory: [],
            pV: { default: {} },
            chessground: cg,
            Interface: {
                removeConnectionIssueWarning() {},
                displayConnectionIssueWarning() {}
            },
            CommLink: { commands: {}, lastMessageTime: Date.now() },
            getConfigValue: async () => false,
            getPlayerColor: async () => 'b'
        };

        window.__e2eInstance = instance;
        window.AcasInstances = [{ instance }];
        document.dispatchEvent(new Event('acas-board-position'));
    }, FRIED_LIVER_FEN);

    // Wait for Pena window to become ready and attach to our live board instance.
    await page.waitForFunction(() => {
        const win = document.querySelector('#pena-window');
        return win && !win.hidden && win.dataset.state === 'ready' && window.__penaSlideDebug?.fen === window.__initialTestFen;
    }, { timeout: 15000 });

    assert.equal(pageErrors.length, 0, `Expected zero page errors on boot, got: ${pageErrors.join('; ')}`);

    // =========================================================================
    // 1. SENTENCE-AS-POWERPOINT-SLIDE (2400ms audio duration > old 1400ms cutoff!)
    // =========================================================================
    const input = page.locator('#pena-window .pena-question-form input');
    await input.fill('What should I play here?');
    await input.press('Enter');

    // Wait for Slide 1 speech to start and render on board.
    await page.waitForFunction(() => window.__penaSlideDebug?.activeSlideIndex === 0 && window.__penaSlideDebug?.speechActive === true, { timeout: 10000 });

    const slide1Start = await page.evaluate(() => ({
        debug: window.__penaSlideDebug,
        sentenceCount: document.querySelectorAll('.pena-answer .pena-slide-sentence').length,
        activeSentenceIndex: document.querySelector('.pena-answer .pena-slide-sentence.is-active-slide')?.dataset.slideIndex ?? null,
        boardSvgShapes: document.querySelectorAll('#board-drawings svg').length
    }));
    assert.equal(slide1Start.sentenceCount, 2, 'Two-sentence reply must render 2 .pena-slide-sentence storyboard spans');
    assert.equal(slide1Start.activeSentenceIndex, '0', 'Sentence 0 must be highlighted with .is-active-slide during Slide 1');
    assert.ok(slide1Start.debug.markingCount > 0, 'Slide 1 must render verified board markings');
    assert.ok(slide1Start.debug.markings.every(m => m.persistent === true), 'Every Slide 1 marking must be audio-lifetime persistent');
    assert.ok(slide1Start.boardSvgShapes > 0, 'Real SVG shapes must be rendered in #board-drawings');

    // Wait 1900ms — well past the old 1400ms premature flash cutoff!
    await page.waitForTimeout(1900);

    const slide1At1900ms = await page.evaluate(() => ({
        debug: window.__penaSlideDebug,
        activeSentenceIndex: document.querySelector('.pena-answer .pena-slide-sentence.is-active-slide')?.dataset.slideIndex ?? null,
        boardSvgShapes: document.querySelectorAll('#board-drawings svg').length
    }));
    assert.equal(slide1At1900ms.debug.activeSlideIndex, 0, 'Slide 1 MUST still be active at t = 1900ms (1400ms premature cutoff is GONE!)');
    assert.equal(slide1At1900ms.activeSentenceIndex, '0', 'Sentence 0 MUST still have .is-active-slide at t = 1900ms');
    assert.ok(slide1At1900ms.debug.markingCount > 0, 'Slide 1 markings MUST still be visible on board at t = 1900ms');
    assert.ok(slide1At1900ms.boardSvgShapes > 0, 'Slide 1 SVG shapes MUST still be present in DOM at t = 1900ms');

    // Wait for Sentence 2 speech to take over as Slide 2.
    await page.waitForFunction(() => window.__penaSlideDebug?.activeSlideIndex === 1 && window.__penaSlideDebug?.speechActive === true, { timeout: 6000 });

    const slide2State = await page.evaluate(() => ({
        debug: window.__penaSlideDebug,
        activeSentenceIndex: document.querySelector('.pena-answer .pena-slide-sentence.is-active-slide')?.dataset.slideIndex ?? null,
        activeCount: document.querySelectorAll('.pena-answer .pena-slide-sentence.is-active-slide').length
    }));
    assert.equal(slide2State.activeSentenceIndex, '1', 'Sentence 1 must take over .is-active-slide when Sentence 2 starts');
    assert.equal(slide2State.activeCount, 1, 'Exactly one sentence should be active at a time');
    assert.ok(slide2State.debug.activeSlideArrows.some(a => a.from === 'd7' && a.to === 'd5'),
        `Slide 2 must show verified d7->d5 arrow, got: ${JSON.stringify(slide2State.debug.activeSlideArrows)}`);
    assert.ok(!slide2State.debug.markings.some(m => m.type === 'arrow' && Array.isArray(m.square) && m.square.join('') === 'g5f7'),
        'Stale Slide 1 arrow g5->f7 must be cleanly replaced when Slide 2 takes over');

    // Wait for Sentence 2 speech to end — board & active highlight must clear cleanly!
    await page.waitForFunction(() => window.__penaSlideDebug?.activeSlideId === null && window.__penaSlideDebug?.markingCount === 0, { timeout: 6000 });

    const afterSpeechEnd = await page.evaluate(() => ({
        activeCount: document.querySelectorAll('.pena-answer .pena-slide-sentence.is-active-slide').length,
        debug: window.__penaSlideDebug
    }));
    assert.equal(afterSpeechEnd.activeCount, 0, 'Active sentence highlight must clear cleanly on speech end');
    assert.equal(afterSpeechEnd.debug.markingCount, 0, 'Board markings must clear cleanly on speech end');

    // =========================================================================
    // 2. INTERACTIVE STORYBOARD REPLAY (Hover & Click Sentence 1)
    // =========================================================================
    const sentence0 = page.locator('.pena-answer .pena-slide-sentence[data-slide-index="0"]').last();
    await sentence0.hover();
    await page.waitForFunction(() => window.__penaSlideDebug?.hoverSlideId !== null && window.__penaSlideDebug?.markingCount > 0, { timeout: 3000 });

    const hoveredState = await page.evaluate(() => ({
        debug: window.__penaSlideDebug,
        hasActiveClass: document.querySelector('.pena-answer .pena-slide-sentence[data-slide-index="0"]')?.classList.contains('is-active-slide')
    }));
    assert.equal(hoveredState.hasActiveClass, true, 'Hovering Sentence 1 must highlight it with .is-active-slide');
    assert.ok(hoveredState.debug.markingCount > 0, 'Hovering Sentence 1 must restore Slide 1 board visuals');

    // Click Sentence 1 to pin Slide 1 persistently even after moving pointer away.
    await sentence0.click();
    await page.mouse.move(5, 5);
    await page.waitForTimeout(150);

    const pinnedState = await page.evaluate(() => ({
        debug: window.__penaSlideDebug,
        hasActiveClass: document.querySelector('.pena-answer .pena-slide-sentence[data-slide-index="0"]')?.classList.contains('is-active-slide')
    }));
    assert.equal(pinnedState.debug.activeSlideIndex, 0, 'Clicking Sentence 1 must pin Slide 1');
    assert.ok(pinnedState.debug.markingCount > 0, 'Pinned Slide 1 visuals must remain visible after pointer moves away');

    // =========================================================================
    // 3. MINIMAL-PIECE LIVE CONCEPT DEMO ("what is a skewer?")
    // =========================================================================
    // Turn off read-aloud so we also verify crisp manual stepping across pills & Prev/Next.
    await page.locator('#pena-window .pena-read-aloud').click();
    assert.equal(await page.locator('#pena-window .pena-read-aloud').getAttribute('aria-pressed'), 'false');

    await input.fill('what is a skewer?');
    await input.press('Enter');

    const banner = page.locator('#pena-window .pena-concept-demo-banner');
    await banner.waitFor({ state: 'visible', timeout: 5000 });
    assert.match(await banner.textContent(), /Concept Example — Live Game Untouched/);

    const demoInit = await page.evaluate(() => ({
        debug: window.__penaSlideDebug,
        liveFen: window.__e2eInstance.currentFen,
        pillTexts: [...document.querySelectorAll('.pena-answer:last-of-type .pena-demo-pill, .pena-turn:last-child .pena-demo-pill')].map(b => b.textContent.trim()),
        overlayFen: document.querySelector('.pena-variation .pena-variation-board')?.dataset.fen || null,
        overlayVisible: Boolean(document.querySelector('.pena-variation') && !document.querySelector('.pena-variation').hidden)
    }));
    assert.equal(demoInit.debug.activeDemo?.id, 'skewer', 'Skewer concept demo must activate');
    assert.equal(demoInit.debug.activeDemo?.currentIndex, 0, 'Skewer demo must start on Slide 1 (index 0)');
    assert.equal(demoInit.debug.activeDemo?.total, 4, 'Skewer demo must have 4 verified slides');
    assert.equal(demoInit.overlayVisible, true, 'Minimal-piece example overlay board must be visible');
    assert.equal(demoInit.overlayFen, SKEWER_SLIDE_0_FEN, 'Overlay board must render the 4-piece Skewer Slide 1 FEN');
    const pieceCount = (demoInit.overlayFen.split(' ')[0].match(/[pnbrqkPNBRQK]/g) || []).length;
    assert.ok(pieceCount >= 3 && pieceCount <= 5, `Skewer demo must use a minimal 3–5 piece board, got ${pieceCount} pieces`);
    assert.equal(demoInit.liveFen, FRIED_LIVER_FEN, 'Live game board FEN must remain 100% UNTOUCHED during Concept Demo!');
    assert.ok(demoInit.pillTexts.includes('Slide 1/4') && demoInit.pillTexts.includes('Slide 2/4') && demoInit.pillTexts.includes('Back to Game'),
        `Demo controls must render slide pills + Back to Game, got: ${JSON.stringify(demoInit.pillTexts)}`);

    // Step to Slide 2 via Slide 2/4 pill!
    await page.locator('.pena-turn').last().locator('.pena-demo-pill[data-slide-index="1"]').click();
    await page.waitForFunction(expectedFen => window.__penaSlideDebug?.variationFen === expectedFen, SKEWER_SLIDE_1_FEN, { timeout: 3000 });

    const demoSlide2 = await page.evaluate(() => ({
        debug: window.__penaSlideDebug,
        bannerText: document.querySelector('#pena-window .pena-concept-demo-banner')?.textContent || '',
        activePillIndex: document.querySelector('.pena-turn:last-child .pena-demo-pill.is-active-slide')?.dataset.slideIndex ?? null
    }));
    assert.equal(demoSlide2.debug.activeDemo?.currentIndex, 1, 'Demo must advance to Slide 2');
    assert.equal(demoSlide2.activePillIndex, '1', 'Slide 2/4 pill must be active');
    assert.match(demoSlide2.bannerText, /Slide 2\/4/);
    assert.ok(demoSlide2.debug.activeSlideArrows.some(a => a.from === 'e1' && a.to === 'e5')
        && demoSlide2.debug.activeSlideArrows.some(a => a.from === 'e1' && a.to === 'e8'),
    'Slide 2 must draw skewer attack (e1->e5) and x-ray (e1->e8) arrows');

    // Step to Slide 3 via Next button!
    await page.locator('.pena-turn').last().locator('.pena-demo-pill[data-demo-nav="next"]').click();
    await page.waitForFunction(expectedFen => window.__penaSlideDebug?.variationFen === expectedFen, SKEWER_SLIDE_2_FEN, { timeout: 3000 });

    // Click "Back to Game" — demo overlay & banner must clear immediately, leaving live game untouched!
    await page.locator('.pena-turn').last().locator('[data-demo-back]').click();
    await banner.waitFor({ state: 'hidden', timeout: 3000 });

    const afterBackToGame = await page.evaluate(() => ({
        debug: window.__penaSlideDebug,
        liveFen: window.__e2eInstance.currentFen,
        overlayCount: document.querySelectorAll('.pena-variation:not([hidden])').length
    }));
    assert.equal(afterBackToGame.debug.activeDemo, null, 'Active demo must clear on Back to Game');
    assert.equal(afterBackToGame.debug.variationVisible, false, 'Variation overlay must close on Back to Game');
    assert.equal(afterBackToGame.overlayCount, 0, 'No visible demo overlay may remain in DOM');
    assert.equal(afterBackToGame.debug.markingCount, 0, 'Demo arrows/squares must clear on Back to Game');
    assert.equal(afterBackToGame.liveFen, FRIED_LIVER_FEN, 'Live game board must remain 100% untouched after Back to Game');

    // Bonus check: re-open demo and simulate a live move played on the board — demo MUST auto-exit immediately!
    await page.locator('.pena-turn').last().locator('.pena-demo-pill[data-slide-index="0"]').click();
    await banner.waitFor({ state: 'visible', timeout: 3000 });
    await page.evaluate(nextFen => {
        window.__e2eInstance.currentFen = nextFen;
        window.__e2eInstance.displayFen = nextFen;
        window.__e2eInstance.chessground.set({ fen: nextFen });
        document.dispatchEvent(new Event('acas-board-position'));
    }, AFTER_D5_FEN);
    await banner.waitFor({ state: 'hidden', timeout: 3000 });

    const afterLiveMove = await page.evaluate(() => window.__penaSlideDebug);
    assert.equal(afterLiveMove.activeDemo, null, 'Playing a live move must exit any active Concept Demo immediately');
    assert.equal(afterLiveMove.activeSlideId, null, 'Playing a live move must clear stale slides immediately');
    assert.equal(afterLiveMove.markingCount, 0, 'Playing a live move must clear stale board markings immediately');

    assert.equal(pageErrors.length, 0, `Expected zero runtime page errors throughout E2E flow, got: ${pageErrors.join('; ')}`);
});

test('Live Board Teaching 2.0: Minimal-mode Concept Demo auto-steps in exact speech lockstep and restores live game cleanly', { timeout: 45000 }, async t => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    t.after(() => context.close());

    await context.routeWebSocket('ws://localhost:2800/', socket => socket.onMessage(() => {}));

    const pageErrors = [];
    const page = await context.newPage();
    page.on('pageerror', error => pageErrors.push(error.message || String(error)));

    await context.addInitScript(() => {
        localStorage.setItem('selectedLanguage', 'us');
        localStorage.setItem('penaReadAloud', 'true');

        const cfg = {
            isTosAccepted: true,
            acasGhostWelcomePending: false,
            AcasConfig: {
                global: {
                    chessEngineProfile: 'default',
                    profiles: { default: {} },
                    penaEnabled: true,
                    penaMode: 'instant',
                    penaCoaching: true,
                    penaTeacher: true,
                    penaFollowLine: true,
                    penaOnlyWhenAsked: true,
                    penaSpeech: 'browser',
                    penaSpeechRate: 1,
                    penaVisualDuration: 5
                }
            }
        };

        window.USERSCRIPT = {
            getValue: key => cfg[key],
            setValue: (key, value) => { cfg[key] = value; },
            deleteValue: key => { delete cfg[key]; },
            listValues: () => Object.keys(cfg),
            getInfo: () => ({ scriptHandler: 'Tampermonkey', script: { version: '2.6.1' } })
        };

        let activeTimer = null;
        let activeUtterance = null;
        window.SpeechSynthesisUtterance = class MockUtterance {
            constructor(text) {
                this.text = text;
                this.lang = 'en-US';
                this.rate = 1;
                this.voice = null;
                this.onstart = null;
                this.onend = null;
                this.onerror = null;
                this.onboundary = null;
            }
        };
        Object.defineProperty(window, 'speechSynthesis', {
            configurable: true,
            value: {
                getVoices: () => [{ voiceURI: 'mock-en', name: 'Mock EN', lang: 'en-US' }],
                speak(utterance) {
                    if(activeTimer !== null) clearTimeout(activeTimer);
                    activeUtterance = utterance;
                    queueMicrotask(() => {
                        if(activeUtterance !== utterance) return;
                        utterance.onstart?.();
                        activeTimer = setTimeout(() => {
                            activeTimer = null;
                            if(activeUtterance !== utterance) return;
                            activeUtterance = null;
                            utterance.onend?.();
                        }, 450);
                    });
                },
                cancel() {
                    if(activeTimer !== null) { clearTimeout(activeTimer); activeTimer = null; }
                    if(activeUtterance) {
                        const cancelled = activeUtterance;
                        activeUtterance = null;
                        cancelled.onend?.();
                    }
                }
            }
        });
    });

    await page.goto(`${url}/app/`);
    await page.locator('#acas-loading-screen').waitFor({ state: 'hidden', timeout: 20000 });

    await page.evaluate(fen => {
        const host = document.createElement('div');
        host.id = 'pena-e2e-minimal-instance';
        host.style.cssText = 'position:fixed;left:24px;top:24px;width:360px;height:360px;z-index:20;';
        host.innerHTML = '<div class="chessboard-components" style="position:relative;width:360px;height:360px;"><div class="chessground-x" style="width:360px;height:360px;"></div></div>';
        document.body.appendChild(host);

        const boardElem = host.querySelector('.chessground-x');
        const cg = window.ChessgroundX(boardElem, {
            fen,
            orientation: 'white',
            dimensions: { width: 8, height: 8 },
            viewOnly: true
        });
        const drawer = new UniversalBoardDrawer(boardElem, {
            boardDimensions: [8, 8],
            orientation: 'w',
            parentElem: document.querySelector('#board-drawings') || document.body,
            zIndex: 500,
            prepend: true
        });
        const instance = {
            instanceID: 'e2e-minimal-board',
            domain: 'chess.com',
            currentFen: fen,
            displayFen: fen,
            environmentSetupRun: true,
            instanceClosed: false,
            instanceElem: host,
            BoardDrawer: drawer,
            boardState: { fen, boardOrientation: 'w', playerColor: 'w' },
            gameStateHistory: [],
            pV: { default: {} },
            chessground: cg,
            Interface: { removeConnectionIssueWarning() {}, displayConnectionIssueWarning() {} },
            CommLink: { commands: {}, lastMessageTime: Date.now() },
            getConfigValue: async () => false,
            getPlayerColor: async () => 'w'
        };
        window.__e2eMinimalInstance = instance;
        window.AcasInstances = [{ instance }];
        document.dispatchEvent(new Event('acas-board-position'));
    }, FRIED_LIVER_FEN);

    await page.waitForFunction(() => window.__penaSlideDebug?.minimalMode === true && window.__penaSlideDebug?.state === 'ready', { timeout: 15000 });

    const input = page.locator('#pena-window .pena-question-form input');
    await input.fill('what is opposition?');
    await input.press('Enter');

    const banner = page.locator('#pena-window .pena-concept-demo-banner');
    await banner.waitFor({ state: 'visible', timeout: 5000 });
    assert.match(await banner.textContent(), /Concept Example — Live Game Untouched/);

    // Speech lockstep must automatically advance from Slide 0 -> Slide 1 -> Slide 2 (final slide of opposition).
    await page.waitForFunction(() => window.__penaSlideDebug?.activeDemo?.id === 'opposition'
        && window.__penaSlideDebug?.activeDemo?.currentIndex >= 1, { timeout: 5000 });
    await page.waitForFunction(() => window.__penaSlideDebug?.activeDemo?.currentIndex >= 2, { timeout: 5000 });

    const midState = await page.evaluate(() => ({
        debug: window.__penaSlideDebug,
        liveFen: window.__e2eMinimalInstance.currentFen
    }));
    assert.equal(midState.liveFen, FRIED_LIVER_FEN, 'Live game board FEN must stay untouched during spoken Minimal-mode Concept Demo');

    // Click banner's "Back to Game" button to restore live game cleanly.
    await page.locator('#pena-window .pena-concept-demo-exit').click();
    await banner.waitFor({ state: 'hidden', timeout: 3000 });
    assert.equal(await page.evaluate(() => window.__penaSlideDebug.activeDemo), null);
    assert.equal(await page.evaluate(() => window.__penaSlideDebug.variationVisible), false);
    assert.equal(pageErrors.length, 0, `Expected zero runtime page errors, got: ${pageErrors.join('; ')}`);
});
