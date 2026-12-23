// Resolved from the script's own location so it works from any page depth.
const lottieJsonUrl = document.currentScript?.src
    ? new URL('../json/lottie.json', document.currentScript.src).href
    : '../assets/json/lottie.json';
const lottieDirUrl = document.currentScript?.src
    ? new URL('../json/lottie/', document.currentScript.src).href
    : '../assets/json/lottie/';

function insertGas(elem) {
    const text = elem?.dataset?.t;
    const rect = elem?.dataset?.r;

    elem.dataset.processed = true;

    const pubId = "ca-pub-7248123202489335";

    if(text) {
        elem.innerHTML = `<ins class="adsbygoogle"
        style="display:block"
        data-ad-format="fluid"
        data-ad-layout-key="-gw-3+1f-3d+2z"
        data-ad-client="${pubId}"
        data-ad-slot="1668980906"></ins>`;
    } else if(rect) {
        elem.innerHTML = `<ins class="adsbygoogle"
        style="display:inline-block;width:320px;height:100px"
        data-ad-client="${pubId}"
        data-ad-slot="9586999372"></ins>`;
    } else {
        elem.innerHTML = `<ins class="adsbygoogle"
        style="display:block; text-align:center;"
        data-ad-layout="in-article"
        data-ad-format="fluid"
        data-ad-client="${pubId}"
        data-ad-slot="4819810311"></ins>`;
    }

    (adsbygoogle = window.adsbygoogle || []).push({});
}

function initMobileNav() {
    const button = document.querySelector(".nav-burger");
    const panel = document.querySelector("#mobile-nav");

    if (!button || !panel) return;

    const setOpen = open => {
        button.setAttribute("aria-expanded", String(open));
        panel.classList.toggle("is-open", open);
    };

    button.addEventListener("click", () => setOpen(!panel.classList.contains("is-open")));
    panel.addEventListener("click", e => { if (e.target.closest("a")) setOpen(false); });
    document.addEventListener("keydown", e => {
        if (e.key === "Escape" && panel.classList.contains("is-open")) {
            setOpen(false);
            button.focus();
        }
    });
}

initMobileNav();

const contributionShare = document.querySelector('.contribution-share');
contributionShare?.addEventListener('click', async () => {
    const status = document.querySelector('#share-status');
    const url = 'https://acaschess.com/';
    status.hidden = true;
    try {
        if (navigator.share) {
            await navigator.share({ title: 'A.C.A.S', url });
        } else if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(url);
            status.textContent = 'Link copied!';
            status.hidden = false;
        } else {
            status.textContent = `Copy this link to share: ${url}`;
            status.hidden = false;
        }
    } catch (error) {
        if (error.name === 'AbortError') return;
        console.error('Could not share A.C.A.S:', error);
        status.textContent = `Could not share: ${error.message}. Copy this link instead: ${url}`;
        status.hidden = false;
    }
});

async function initIntroTagline() {
    const tagline = document.querySelector('.large-intro-tagline');
    if (!tagline) return;
    try {
        const fonts = await document.fonts.load('48px "Whisper"', tagline.textContent);
        if (!fonts.length) throw new Error('Whisper font is unavailable');
        tagline.classList.add('font-ready');
    } catch (error) {
        console.error('Intro tagline font failed to load:', error);
    }
}

initIntroTagline();

function initStickyHeader() {
    const header = document.querySelector("main > header");
    if (!header) return;

    let ticking = false;
    const update = () => {
        ticking = false;
        const scrolled = (window.scrollY || document.documentElement.scrollTop) > 0;
        header.classList.toggle("is-stuck", scrolled && header.getBoundingClientRect().top <= 0);
    };

    window.addEventListener("scroll", () => {
        if (!ticking) {
            ticking = true;
            requestAnimationFrame(update);
        }
    }, { passive: true });
    update();
}

initStickyHeader();

function initLottieAndGas() {
    const lottieElement = document.querySelector("#lottie-animation");

    if (lottieElement && !lottieElement.dataset.lottieLoaded && typeof lottie !== 'undefined') {
        lottie.loadAnimation({
            container: lottieElement,
            renderer: 'svg',
            loop: true,
            autoplay: true,
            path: lottieJsonUrl
        });
        lottieElement.dataset.lottieLoaded = "true"; // Prevent duplicate loading
    }

    if (typeof lottie !== 'undefined') {
        const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        document.querySelectorAll('[data-lottie]').forEach((el) => {
            if (el.dataset.lottieLoaded) return;
            const name = el.dataset.lottie;
            if (!name || !/^[a-z0-9-]+$/i.test(name)) return;
            el.dataset.lottieLoaded = 'true';
            const anim = lottie.loadAnimation({
                container: el,
                renderer: 'svg',
                loop: !reducedMotion,
                autoplay: !reducedMotion,
                path: lottieDirUrl + name + '.json'
            });
            if (reducedMotion) {
                anim.addEventListener('DOMLoaded', () => {
                    const mid = Math.round((anim.totalFrames || 120) * 0.6);
                    anim.goToAndStop(mid, true);
                });
            } else if (typeof IntersectionObserver !== 'undefined') {
                const io = new IntersectionObserver((entries) => {
                    for (const entry of entries) {
                        if (entry.isIntersecting) anim.play();
                        else anim.pause();
                    }
                }, { rootMargin: '80px' });
                io.observe(el);
            }
        });
    }

    [...document.querySelectorAll('.gas')]
        .filter(x => !x.dataset.processed)
        .forEach(insertGas);
}

initLottieAndGas();

const observer = new MutationObserver((mutations, obs) => {
    initLottieAndGas();
});

observer.observe(document.body, { childList: true, subtree: true });

(() => {
    function secureLink(a) {
        if(!a || a.tagName !== 'A') return;

        a.setAttribute('rel', 'noopener noreferrer');
        a.setAttribute('referrerpolicy', 'no-referrer');
    }

    function secureAllLinks(root = document) {
        const links = root.querySelectorAll('a[href]');
        links.forEach(secureLink);
    }

    secureAllLinks();

    const observer = new MutationObserver((mutations) => {
        for(const mutation of mutations) {
            mutation.addedNodes.forEach((node) => {
                if(node.nodeType !== 1) return;
                if(node.tagName === 'A') secureLink(node);
                if(node.querySelectorAll) secureAllLinks(node);
            });
        }
    });

    observer.observe(document.documentElement, {
        childList: true,
        subtree: true
    });
})();

/* Lazy self-hosted KaTeX renderer for [data-latex] equations on editorial & info pages */
(function initAcasMath() {
    const scriptEl = document.currentScript ||
        Array.from(document.scripts).find((s) => s.src && s.src.includes('site-additional-content.js'));
    const katexBaseUrl = scriptEl && scriptEl.src
        ? new URL('../libraries/katex/', scriptEl.src).href
        : '/assets/libraries/katex/';

    function renderAllMath(nodes) {
        if(!window.katex) return;
        nodes.forEach((el) => {
            if(el.classList.contains('is-rendered')) return;
            const tex = el.getAttribute('data-latex');
            if(!tex) return;
            const displayMode = el.classList.contains('acas-math-block');
            try {
                window.katex.render(tex, el, {
                    displayMode,
                    throwOnError: false,
                    strict: 'ignore'
                });
                el.classList.add('is-rendered');
            } catch (err) {
                el.classList.add('is-fallback');
                if(displayMode && !el.textContent.trim()) {
                    el.textContent = el.getAttribute('data-fallback') || tex;
                }
            }
        });
    }

    function markFallback(nodes) {
        nodes.forEach((el) => {
            if(el.classList.contains('is-rendered')) return;
            el.classList.add('is-fallback');
            if(el.classList.contains('acas-math-block') && !el.textContent.trim()) {
                el.textContent = el.getAttribute('data-fallback') || el.getAttribute('data-latex') || '';
            }
        });
    }

    function loadAndRender() {
        const nodes = Array.from(document.querySelectorAll('[data-latex]'));
        if(!nodes.length) return;

        if(window.katex) {
            renderAllMath(nodes);
            return;
        }

        const cssHref = katexBaseUrl + 'katex.min.css';
        const jsSrc = katexBaseUrl + 'katex.min.js';

        let cssReady = false;
        let jsReady = Boolean(window.katex);
        const maybeRender = () => {
            if(cssReady && jsReady) renderAllMath(nodes);
        };

        let link = document.querySelector('link[data-acas-katex]');
        if(link) {
            if(link.sheet) {
                cssReady = true;
            } else {
                link.addEventListener('load', () => { cssReady = true; maybeRender(); }, { once: true });
                link.addEventListener('error', () => { cssReady = true; maybeRender(); }, { once: true });
            }
        } else {
            link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = cssHref;
            link.setAttribute('data-acas-katex', 'true');
            link.addEventListener('load', () => { cssReady = true; maybeRender(); }, { once: true });
            link.addEventListener('error', () => { cssReady = true; maybeRender(); }, { once: true });
            document.head.appendChild(link);
        }

        const existingScript = document.querySelector('script[data-acas-katex]');
        if(existingScript) {
            existingScript.addEventListener('load', () => { jsReady = true; maybeRender(); }, { once: true });
            existingScript.addEventListener('error', () => markFallback(nodes), { once: true });
            return;
        }

        const script = document.createElement('script');
        script.src = jsSrc;
        script.defer = true;
        script.setAttribute('data-acas-katex', 'true');
        script.addEventListener('load', () => { jsReady = true; maybeRender(); }, { once: true });
        script.addEventListener('error', () => markFallback(nodes), { once: true });
        document.head.appendChild(script);
    }

    if(document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', loadAndRender, { once: true });
    } else {
        loadAndRender();
    }
})();

/* Shared SVG inner-bevel 3D filter for .acas-figure bar-chart rects */
(function initAcasBarFilter() {
    function inject() {
        if(!document.querySelector('.acas-figure svg') || document.getElementById('acas-bar-3d')) return;
        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('width', '0');
        svg.setAttribute('height', '0');
        svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none;';
        svg.innerHTML =
            '<defs>' +
                '<filter id="acas-bar-3d" x="0%" y="0%" width="100%" height="100%" color-interpolation-filters="sRGB">' +
                    /* Top inner highlight (clipped to SourceAlpha) */
                    '<feOffset dx="0" dy="2" in="SourceAlpha" result="hiOff"/>' +
                    '<feGaussianBlur stdDeviation="1.4" in="hiOff" result="hiBlur"/>' +
                    '<feComposite in="SourceAlpha" in2="hiBlur" operator="out" result="hiEdge"/>' +
                    '<feFlood flood-color="#ffffff" flood-opacity="0.24" result="hiColor"/>' +
                    '<feComposite in="hiColor" in2="hiEdge" operator="in" result="hiFinal"/>' +
                    /* Bottom inner shade (clipped to SourceAlpha) */
                    '<feOffset dx="0" dy="-3.5" in="SourceAlpha" result="shOff"/>' +
                    '<feGaussianBlur stdDeviation="2.2" in="shOff" result="shBlur"/>' +
                    '<feComposite in="SourceAlpha" in2="shBlur" operator="out" result="shEdge"/>' +
                    '<feFlood flood-color="#000000" flood-opacity="0.30" result="shColor"/>' +
                    '<feComposite in="shColor" in2="shEdge" operator="in" result="shFinal"/>' +
                    '<feMerge>' +
                        '<feMergeNode in="SourceGraphic"/>' +
                        '<feMergeNode in="hiFinal"/>' +
                        '<feMergeNode in="shFinal"/>' +
                    '</feMerge>' +
                '</filter>' +
            '</defs>';
        document.body.appendChild(svg);
    }

    if(document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', inject, { once: true });
    } else {
        inject();
    }
})();

/* Compact inline FEN pills with truncated preview and one-click copy */
(function initAcasFenPills() {
    const COPY_ICON = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V3.75A1.25 1.25 0 0 0 9.25 2.5h-5.5A1.25 1.25 0 0 0 2.5 3.75v5.5A1.25 1.25 0 0 0 3.75 10.5H5.5"/></svg>';
    const CHECK_ICON = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.5"/></svg>';

    function isValidFen(str) {
        if(!str || str.length < 15 || str.length > 100) return false;
        const parts = str.trim().split(/\s+/);
        if(parts.length !== 1 && parts.length !== 6 && parts.length !== 4) return false;
        const ranks = parts[0].split('/');
        if(ranks.length !== 8) return false;
        for(const rank of ranks) {
            if(!/^[pnbrqkPNBRQK1-8]+$/.test(rank)) return false;
            let count = 0;
            for(const ch of rank) {
                count += ch >= '1' && ch <= '8' ? Number(ch) : 1;
            }
            if(count !== 8) return false;
        }
        if(parts.length >= 2 && parts[1] !== 'w' && parts[1] !== 'b') return false;
        return true;
    }

    async function copyText(text) {
        if(navigator.clipboard && navigator.clipboard.writeText) {
            try {
                await navigator.clipboard.writeText(text);
                return true;
            } catch (_) {}
        }
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none;';
        document.body.appendChild(ta);
        ta.select();
        let ok = false;
        try { ok = document.execCommand('copy'); } catch (_) {}
        ta.remove();
        return ok;
    }

    function enhanceFens() {
        const codes = document.querySelectorAll('.markdown-section code');
        codes.forEach((codeEl) => {
            if(codeEl.closest('pre') || codeEl.closest('.acas-fen-pill')) return;
            const text = (codeEl.textContent || '').trim();
            if(!isValidFen(text)) return;

            const pill = document.createElement('span');
            pill.className = 'acas-fen-pill';
            pill.title = text;

            const tag = document.createElement('span');
            tag.className = 'acas-fen-tag';
            tag.textContent = 'FEN';

            const snippet = document.createElement('span');
            snippet.className = 'acas-fen-code';
            snippet.textContent = text;

            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'acas-fen-copy';
            btn.setAttribute('aria-label', 'Copy FEN');
            btn.title = 'Copy full FEN';
            btn.innerHTML = COPY_ICON;

            let resetTimer = null;
            btn.addEventListener('click', async () => {
                const ok = await copyText(text);
                if(!ok) return;
                btn.classList.add('is-copied');
                btn.setAttribute('aria-label', 'Copied FEN');
                btn.innerHTML = CHECK_ICON;
                if(resetTimer) clearTimeout(resetTimer);
                resetTimer = setTimeout(() => {
                    btn.classList.remove('is-copied');
                    btn.setAttribute('aria-label', 'Copy FEN');
                    btn.innerHTML = COPY_ICON;
                }, 1500);
            });

            pill.append(tag, snippet, btn);
            codeEl.replaceWith(pill);
        });
    }

    if(document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', enhanceFens, { once: true });
    } else {
        enhanceFens();
    }
})();