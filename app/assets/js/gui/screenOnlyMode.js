const dismissedKey = 'acasScreenOnlyBannerDismissed';
const dismissDuration = 30 * 24 * 60 * 60 * 1000;
const maxTimeout = 2 ** 31 - 1;

export function screenOnlyText(key) {
    return TRANS_OBJ?.screenOnly?.[key] ?? {
        name: 'Screen sharing mode',
        title: 'Chess Analysis with A.C.A.S',
        banner: '{userscript} for faster and steadier moves (on phones too) or the {server} for a safer external desktop setup',
        install: 'Get the userscript',
        dismiss: 'Dismiss',
        welcome: "It looks like you're using A.C.A.S without the userscript. To draw over your board, install the {userscript} or the {server}.",
        userscript: 'userscript',
        server: 'local server',
        tos: "Glad you're here! It looks like you don't have a userscript installed, so for now we can only show moves and analysis in this app.\n\nTo get started, share your screen with the chessboard on it. Install the userscript anytime to use features right on the chess site <𝟑 .ᐟ",
        waitingTitle: 'Share a chessboard',
        captureGesture: 'Press Screenshare to choose your board'
    }[key];
}

function translate() {
    if(!window.ACAS_SCREENSHARE_ONLY) return;
    const direction = FULL_TRANS_OBJ?.textDirection
        ?? (['arab', 'ir', 'il'].includes(localStorage.getItem('selectedLanguage')) ? 'rtl' : 'auto');
    document.title = screenOnlyText('title');
    for(const element of document.querySelectorAll('[data-screen-only-text]')) {
        const value = screenOnlyText(element.dataset.screenOnlyText);
        if(element.textContent !== value) element.textContent = value;
        element.dir = direction;
    }
    const bannerText = document.querySelector('[data-screen-only-banner-text]');
    const bannerIcon = bannerText.querySelector('i');
    const bannerLinks = Object.fromEntries(['userscript', 'server'].map(key => {
        const link = bannerText.querySelector(`[data-screen-only-banner-link="${key}"]`);
        link.textContent = screenOnlyText(key === 'userscript' ? 'install' : key);
        return [key, link];
    }));
    bannerText.replaceChildren(bannerIcon, ...screenOnlyText('banner').split(/(\{userscript\}|\{server\})/)
        .map(part => bannerLinks[part.slice(1, -1)] ?? document.createTextNode(part)));
    bannerText.dir = direction;
    const paragraph = document.querySelector('[data-screen-only-welcome]');
    const links = Object.fromEntries(['userscript', 'server'].map(key => {
        const link = paragraph.querySelector(`[data-screen-only-link="${key}"]`);
        link.textContent = screenOnlyText(key);
        return [key, link];
    }));
    paragraph.replaceChildren(...screenOnlyText('welcome').split(/(\{userscript\}|\{server\})/)
        .map(part => links[part.slice(1, -1)] ?? document.createTextNode(part)));
    paragraph.hidden = false;
    paragraph.dir = direction;
    const social = document.querySelector('.greasyfork-button');
    if(document.documentElement.classList.contains('screen-only-dismissed')) {
        social.title = screenOnlyText('install');
        social.setAttribute('aria-label', social.title);
    }
    const dismiss = document.querySelector('[data-screen-only-dismiss]');
    dismiss.title = screenOnlyText('dismiss');
    dismiss.setAttribute('aria-label', dismiss.title);
    const banner = document.getElementById('screen-only-banner');
    banner.setAttribute('aria-label', screenOnlyText('name'));
    banner.dir = direction;
}

document.addEventListener('acas-translations-updated', translate);

function dismissBanner() {
    document.getElementById('screen-only-banner').hidden = true;
    document.documentElement.classList.add('screen-only-dismissed');
    const social = document.querySelector('.greasyfork-button');
    social.href = 'https://greasyfork.org/en/scripts/459137';
    social.querySelector('i').className = 'bi bi-download';
    translate();
}

export async function initializeScreenOnlyMode() {
    if(!window.ACAS_SCREENSHARE_ONLY) return;
    document.documentElement.classList.add('screen-only-mode');
    for(const [selector, key] of [
        ['.tos-description', 'tos'],
        ['#no-instances-title', 'waitingTitle']
    ]) document.querySelector(selector).dataset.screenOnlyText = key;
    const banner = document.getElementById('screen-only-banner');
    const social = document.querySelector('.greasyfork-button');
    const feedbackTitle = social.getAttribute('title');
    const feedbackLabel = social.getAttribute('aria-label');
    let serverConnected = localStorage.getItem('acasLocalServerConnected') === 'true';
    let bannerStage = 'initial';
    let bannerTimer;

    function restoreFeedback() {
        document.documentElement.classList.remove('screen-only-dismissed');
        social.href = 'https://greasyfork.org/en/scripts/459137/feedback';
        social.querySelector('i').className = 'bi bi-chat-text';
        social.setAttribute('title', feedbackTitle);
        if(feedbackLabel === null) social.removeAttribute('aria-label');
        else social.setAttribute('aria-label', feedbackLabel);
    }

    function hideForServer() {
        serverConnected = true;
        clearTimeout(bannerTimer);
        banner.hidden = true;
        restoreFeedback();
    }

    document.addEventListener('acas-local-server-connected', hideForServer);
    window.addEventListener('storage', event => {
        if(event.key === 'acasLocalServerConnected' && event.newValue === 'true') hideForServer();
    });

    function showBanner() {
        if(serverConnected) return;
        banner.hidden = false;
        restoreFeedback();
    }

    async function scheduleBanner(dismissedAt) {
        if(serverConnected) return;
        const remaining = dismissDuration - (Date.now() - dismissedAt);
        if(remaining <= 0 || remaining > dismissDuration) {
            await USERSCRIPT.setValue(dismissedKey, { stage: 'final' });
            bannerStage = 'final';
            showBanner();
            return;
        }
        dismissBanner();
        bannerTimer = setTimeout(() => {
            scheduleBanner(dismissedAt).catch(error => console.error('Could not schedule the screen sharing banner', error));
        }, Math.min(remaining, maxTimeout));
    }

    let state = await USERSCRIPT.getValue(dismissedKey);
    if(state === true || typeof state === 'number' && Number.isFinite(state)) {
        state = { stage: 'waiting', dismissedAt: state === true ? Date.now() : state };
        await USERSCRIPT.setValue(dismissedKey, state);
    }
    if(serverConnected) {
        hideForServer();
    } else if(state?.stage === 'reminder') {
        await USERSCRIPT.setValue(dismissedKey, { stage: 'waiting', dismissedAt: Date.now() });
        bannerStage = 'reminder';
        showBanner();
    } else if(state?.stage === 'waiting' && Number.isFinite(state.dismissedAt)) {
        bannerStage = 'waiting';
        await scheduleBanner(state.dismissedAt);
    } else if(state?.stage === 'dismissed') {
        bannerStage = 'dismissed';
        dismissBanner();
    } else {
        bannerStage = state?.stage === 'final' ? 'final' : 'initial';
        showBanner();
    }
    banner.querySelector('[data-screen-only-dismiss]').onclick = async () => {
        if(bannerStage === 'initial') {
            await USERSCRIPT.setValue(dismissedKey, { stage: 'reminder' });
            if(!serverConnected) dismissBanner();
        } else if(bannerStage === 'reminder') {
            const dismissedAt = Date.now();
            await USERSCRIPT.setValue(dismissedKey, { stage: 'waiting', dismissedAt });
            bannerStage = 'waiting';
            await scheduleBanner(dismissedAt);
        } else if(bannerStage === 'final') {
            await USERSCRIPT.setValue(dismissedKey, { stage: 'dismissed' });
            bannerStage = 'dismissed';
            if(!serverConnected) dismissBanner();
        }
    };
    translate();
}

const unavailable = new Set([
    'alwaysMyTurn', 'autoMove', 'autoMoveLegit', 'legitModeType',
    'autoMoveRandom', 'autoMoveAfterUser'
]);
// These work through the server's screen overlay, so they follow Draw on screen.
const drawingKeys = ['displayMovesOnExternalSite', 'renderOnExternalSite', 'feedbackOnExternalSite', 'movesOnDemand'];

export function applyScreenOnlySettingAvailability(input) {
    if(!window.ACAS_SCREENSHARE_ONLY || !input) return;
    const key = input.dataset.key;
    if(drawingKeys.includes(key)) {
        const overlay = document.querySelector('input[data-key="ghostScreenOverlay"]')?.checked;
        const learning = document.querySelector('input[data-key="learningMode"]')?.checked;
        const feedback = ['enableMoveRatings', 'enableEnemyFeedback']
            .some(key => document.querySelector(`input[data-key="${key}"]`)?.checked);
        const disabled = !overlay || key === 'feedbackOnExternalSite' && (learning || !feedback);
        const setting = input.closest('.custom-input');
        input.disabled = disabled;
        setting.inert = disabled;
        setting.setAttribute('aria-disabled', String(disabled));
        setting.classList.toggle('screen-only-unavailable', disabled);
        return;
    }
    if(input.dataset.key === 'isUserscriptGhost') {
        // Keep the adjacent server settings button usable.
        input.disabled = true;
        input.closest('.checkbox-container').classList.add('screen-only-unavailable');
    } else if(unavailable.has(input.dataset.key)) {
        const setting = input.closest('.custom-input');
        if(!setting) return;
        input.disabled = true;
        setting.inert = true;
        setting.setAttribute('aria-disabled', 'true');
        setting.classList.add('screen-only-unavailable');
    }
}

document.addEventListener('acas-settings-updated', () => {
    document.querySelectorAll('input[data-key]').forEach(applyScreenOnlySettingAvailability);
});
for(const name of ['change', 'acas-value-set']) document.addEventListener(name, event => {
    if(event.target.dataset?.key !== 'ghostScreenOverlay') return;
    for(const key of drawingKeys)
        applyScreenOnlySettingAvailability(document.querySelector(`input[data-key="${key}"]`));
}, true);
