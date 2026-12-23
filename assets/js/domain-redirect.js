(() => {
    if (location.hostname === 'psyyke.github.io') {
        const prefix = '/A.C.A.S';
        if (location.pathname === prefix || location.pathname.startsWith(prefix + '/')) {
            const destination = new URL('https://acaschess.com/');
            destination.pathname = location.pathname.slice(prefix.length) || '/';
            destination.search = location.search;
            destination.hash = location.hash;
            location.replace(destination.href);
            return;
        }
    }

    if (/\/(?:app|board)(?:\/|$)/i.test(location.pathname)) return;

    const STORAGE_KEY = 'acas-site-theme';
    const root = document.documentElement;
    const systemDarkQuery = typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;

    function getSystemTheme() {
        return systemDarkQuery?.matches ? 'dark' : 'light';
    }

    function readStoredTheme() {
        try {
            const stored = localStorage.getItem(STORAGE_KEY);
            if (stored === 'dark' || stored === 'light') return stored;
        } catch {}
        return null;
    }

    function resolveInitialTheme() {
        return readStoredTheme() || getSystemTheme();
    }

    function syncToggleButtons(theme) {
        const isDark = theme === 'dark';
        const label = isDark ? 'Switch to light mode' : 'Switch to dark mode';
        document.querySelectorAll('.theme-toggle').forEach((btn) => {
            btn.setAttribute('aria-pressed', String(isDark));
            btn.setAttribute('aria-label', label);
            btn.setAttribute('title', label);
        });
    }

    function applySiteTheme(nextTheme, persist = false) {
        const theme = nextTheme === 'dark' ? 'dark' : 'light';
        root.dataset.siteTheme = theme;
        root.style.colorScheme = theme;
        if (persist) {
            try {
                localStorage.setItem(STORAGE_KEY, theme);
            } catch {}
        }
        syncToggleButtons(theme);
        return theme;
    }

    applySiteTheme(resolveInitialTheme(), false);

    window.__acasSetSiteTheme = (theme) => applySiteTheme(theme, true);
    window.__acasToggleSiteTheme = () =>
        applySiteTheme(root.dataset.siteTheme === 'dark' ? 'light' : 'dark', true);

    if (systemDarkQuery) {
        const handleSystemThemeChange = (event) => {
            if (!readStoredTheme()) {
                applySiteTheme(event.matches ? 'dark' : 'light', false);
            }
        };
        if (typeof systemDarkQuery.addEventListener === 'function') {
            systemDarkQuery.addEventListener('change', handleSystemThemeChange);
        } else if (typeof systemDarkQuery.addListener === 'function') {
            systemDarkQuery.addListener(handleSystemThemeChange);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => syncToggleButtons(root.dataset.siteTheme), { once: true });
    } else {
        syncToggleButtons(root.dataset.siteTheme);
    }

    document.addEventListener('click', (event) => {
        const button = event.target?.closest?.('.theme-toggle');
        if (!button) return;
        event.preventDefault();
        window.__acasToggleSiteTheme();
    });

    window.addEventListener('storage', (event) => {
        if (event.key === STORAGE_KEY) {
            const next = (event.newValue === 'dark' || event.newValue === 'light')
                ? event.newValue
                : getSystemTheme();
            applySiteTheme(next, false);
        }
    });
})();

