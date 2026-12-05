const stylesheets = new Map();
const images = new Map();
const observers = new WeakMap();
const pause = delay => new Promise(resolve => setTimeout(resolve, delay));

async function retryAsset(load, description) {
    let attempt = 0;
    for(;;) {
        try {
            return await load(attempt);
        } catch(error) {
            if(attempt === 0) console.warn('[Chess pieces] Retrying', description, error);
            await pause(Math.min(1000 * 2 ** attempt++, 30000));
        }
    }
}

function loadStylesheet(font) {
    if(!stylesheets.has(font)) {
        stylesheets.set(font, retryAsset(async attempt => {
            const original = document.querySelector(`link[href*="theme-${font}.css"]`);
            if(original?.sheet) {
                try {
                    void original.sheet.cssRules;
                    return original.sheet;
                } catch(error) {
                    if(error.name !== 'SecurityError') throw error;
                    if(attempt === 0) console.warn('[Chess pieces] Reloading unavailable stylesheet', font, error);
                }
            }

            const link = document.createElement('link');
            link.rel = 'stylesheet';
            const url = new URL(`../../../../assets/css/theme-${font}.css`, import.meta.url);
            url.searchParams.set('piece-retry', attempt);
            link.href = url.href;
            try {
                await new Promise((resolve, reject) => {
                    const timer = setTimeout(() => reject(new Error('Stylesheet timed out')), 10000);
                    link.onload = () => { clearTimeout(timer); resolve(); };
                    link.onerror = () => { clearTimeout(timer); reject(new Error('Stylesheet failed')); };
                    if(original) original.after(link);
                    else document.head.append(link);
                });
                void link.sheet.cssRules;
                original?.remove();
                return link.sheet;
            } catch(error) {
                link.remove();
                throw error;
            }
        }, `${font} stylesheet`));
    }
    return stylesheets.get(font);
}

function loadImage(source) {
    if(!images.has(source)) {
        images.set(source, retryAsset(async attempt => {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 10000);
            let loaded;
            try {
                const response = await fetch(source, {
                    signal: controller.signal,
                    cache: attempt ? 'reload' : 'default'
                });
                if(!response.ok) throw new Error(`Piece image returned ${response.status}`);
                loaded = URL.createObjectURL(await response.blob());
                const image = new Image();
                image.src = loaded;
                await image.decode();
                return loaded;
            } catch(error) {
                if(loaded) URL.revokeObjectURL(loaded);
                throw error;
            } finally {
                clearTimeout(timer);
            }
        }, source));
    }
    return images.get(source);
}

export function watchPieceTheme(container, font) {
    observers.get(container)?.disconnect();
    let queued = false;
    const refresh = async () => {
        const sheet = await loadStylesheet(font);
        if(!container.isConnected || !container.classList.contains(font)) return;
        const pieces = [...container.querySelectorAll('piece')];
        await Promise.all([...sheet.cssRules].map(async rule => {
            const match = rule.selectorText && /^url\(["']?(.*?)["']?\)$/.exec(rule.style.backgroundImage);
            if(!match || /^(data|blob):/.test(match[1])) return;
            if(!pieces.some(piece => piece.matches(rule.selectorText))) return;
            const source = new URL(match[1], sheet.href).href;
            const loaded = await loadImage(source);
            // A successful preload alone does not repaint a failed CSS image.
            rule.style.backgroundImage = `url("${loaded}")`;
        }));
    };
    const schedule = () => {
        if(queued) return;
        queued = true;
        queueMicrotask(() => {
            queued = false;
            refresh().catch(error => console.error('[Chess pieces] Could not restore piece images', error));
        });
    };
    const observer = new MutationObserver(records => {
        if(records.some(record => record.type === 'childList' || record.target.tagName === 'PIECE')) schedule();
    });
    observer.observe(container, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    observers.set(container, observer);
    schedule();
}
