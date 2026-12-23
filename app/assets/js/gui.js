import { acasInstanceContainer, settingsNavbarGlobalElem, importSettingsBtn, exportSettingsBtn, resetSettingsBtn,
    noInstancesSitesElem, seeSupportedSitesBtn, ttsNameDropdownElem, userscriptInfoElem, updateYourUserscriptElem,
    decreaseInstanceSizeBtn, increaseInstanceSizeBtn, addNewProfileBtn, beggingFloaty, profileListContainerElem,
    settingsContainerElem, settingsHeaderElem, settingsPanelsElem, settingContainerElem,
    webhookMessageTemplateInput, webhookTemplateHighlightElem, themeColorInput,
    backgroundTextureInput, customBackgroundBlurInput, customBackgroundDimInput, getActivityLogElements } from './gui/elementDeclarations.js';
import { importSettings, exportSettings, resetSettings, migrateRenderingSettings, migrateFeedbackSettings, migratePipSettings, migrateSuggestionMixSettings, queueConfigUpdate } from './gui/settings.js';
import { migrateFutureMoveSettings } from './instance/futureMoves.js';
import { initializeDropdowns, addDropdownItem } from './gui/domDropdown.js';
import { monitorInstances, monitorInstanceTabs, toggleSelectedNavbarItem } from './gui/instances.js';
import { initializeInputElems, setInputValue, getInputValue } from './gui/domInputs.js';
import { incrementUserUsageStat, updateUserUsageStats } from './gui/stats.js';
import { fillProfileTabs, createNewProfile } from './gui/profiles.js';
import { updatePipData } from './gui/pip.js';
import { initializeDynamicSettings } from './gui/dynamicSettings.js';
import { initializeActivityLog } from './gui/activityLog.js';
import { initializeCustomBackground, setCustomBackgroundBlur, setCustomBackgroundDim, updateCustomBackgroundControls } from './gui/customBackground.js';
import { waitForBackgroundImages } from './gui/backgroundReady.js';
import { initializeBackgroundGrain } from './gui/backgroundGrain.js';
import { initializeStarfield } from './gui/starfield.js';
import { initializeAppearanceTranslations } from './gui/appearanceTranslations.js';
import { initializePolyglotBookLoader } from './gui/openingBook.js';
import { initializePersonalityLoader } from './gui/personality.js';
import { migrateHintSettings } from './misc/learningHints.js';
import { initializeHintPieceFilters } from './gui/hintPieceFilters.js';
import { initializeSuggestionMix } from './gui/suggestionMix.js';
import { initializeLc0Weights } from './gui/lc0Weights.js';
import { initializeMaia3Models } from './gui/maia3Models.js';
import { initializePenaSettings } from '../engines/pena-v2/app-settings.js';
import { initializePena } from '../engines/pena-v2/service.js';
import { initializeScreenBoard } from './gui/screenBoard.js';
import { initializeLocalPlay } from './gui/localPlay.js';
import { migrateLegacyPenaSettings, migrateLegacyPenaStorage } from '../engines/pena-v2/migrate.js';
import { removeOldExternalEngineSettings } from './gui/externalEngine.js';

export const guiBroadcastChannel = new BroadcastChannel(GUI_BROADCAST_NAME);
let initialized = false;

function setupSettingsContainerHoverRecovery() {
    const settingsContainer = settingsContainerElem;

    if(!settingsContainer) return;

    const setActive = (active) => settingsContainer.classList.toggle('is-active', active);

    settingsContainer.addEventListener('pointerenter', () => setActive(true));
    settingsContainer.addEventListener('pointerleave', () => setActive(false));
    settingsContainer.addEventListener('pointerdown', () => setActive(true));

    document.addEventListener('pointerdown', event => {
        if(!settingsContainer.contains(event.target)) setActive(false);
    });
}

function setupSettingsHeaderBackground() {
    const settingsHeader = settingsHeaderElem;

    if(!settingsHeader) return;

    const updateHeight = () => document.body.style.setProperty(
        '--settings-header-height', `${settingsHeader.offsetHeight}px`
    );

    updateHeight();
    new ResizeObserver(updateHeight).observe(settingsHeader);
}

function initializeWebhookTemplateEditor() {
    const textarea = webhookMessageTemplateInput;
    const highlight = webhookTemplateHighlightElem;

    if(!textarea || !highlight) return;

    const translatePlaceholder = () => {
        textarea.placeholder = TRANS_OBJ?.activityLog?.discordMessagePlaceholder ?? 'Write your Discord message here...';
    };

    document.addEventListener('acas-translations-updated', translatePlaceholder);
    translatePlaceholder();

    const escapeHtml = value => value.replace(/[&<>"']/g, character => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[character]));

    const updateHighlight = () => {
        const escaped = escapeHtml(textarea.value);
        highlight.innerHTML = escaped.replace(/\{[a-zA-Z][a-zA-Z0-9_]*\}/g,
            variable => `<span class="webhook-variable">${variable}</span>`
        ) + '\n';
        highlight.style.transform = `translate(${-textarea.scrollLeft}px, ${-textarea.scrollTop}px)`;
    };

    textarea.addEventListener('input', updateHighlight);
    textarea.addEventListener('scroll', updateHighlight);
    textarea.addEventListener('acas-value-set', updateHighlight);
    updateHighlight();
}

export function setThemeColorHex(value) {
    document.body.style['background-color'] = value || null;
    document.documentElement.style.setProperty('--background-texture-base', value || '#5f8895');
    acasInstanceContainer.style['background-color'] = value || null;
    updatePipData({ [THEME_COLOR_STORAGE_KEY]: value });
    localStorage.setItem(THEME_COLOR_STORAGE_KEY, value);
}

export function highlightSettingElem(targetElem, cb) {
    if(!targetElem) return;

    const subtleElems = [settingsHeaderElem, settingsPanelsElem, settingContainerElem].filter(x => x);

    // Settings inside a floaty are hidden until its dialog is open, outermost first.
    const closedDialogs = [];
    for(let dialog = targetElem.closest('dialog'); dialog; dialog = dialog.parentElement?.closest('dialog')) {
        if(!dialog.open) closedDialogs.unshift(dialog);
    }

    closedDialogs.forEach(dialog => dialog.showModal());
    if(closedDialogs.length) document.body.style.overflow = 'hidden';

    targetElem.scrollIntoView({ behavior: 'smooth', block: 'center' });
    
    targetElem.classList.add('setting-highlight');
    subtleElems.forEach(elem => elem.classList.add('setting-panel-highlight'));

    setTimeout(() => {
        targetElem.classList.remove('setting-highlight');
        subtleElems.forEach(elem => elem.classList.remove('setting-panel-highlight'));

        if(cb) cb();
    }, 5000);
}

function changeBoardSizeModifier(change) {
    const instanceSize = Number(localStorage.getItem(INSTANCE_SIZE_KEY));
    const boardSizeModifier = Number(localStorage.getItem(BOARD_SIZE_MODIFIER_KEY));
    
    const MIN_MODIFIER = 0.3;

    const newBoardSizeModifier = Math.max(
        MIN_MODIFIER,
        boardSizeModifier + change
    );

    localStorage.setItem(BOARD_SIZE_MODIFIER_KEY, newBoardSizeModifier);

    const instanceElems = [...document.querySelectorAll('.acas-instance')];

    instanceElems.forEach(elem => {
        elem.style.width = `${instanceSize * newBoardSizeModifier}px`;
    });
}

function fillChessVariantDropdowns(arr) {
    const chessVariantsArr = arr.sort((a, b) => a.localeCompare(b));
    const chessVariantDropdownElems = [...document.querySelectorAll('#chess-variant-dropdown')];

    chessVariantDropdownElems
        .filter(elem => !elem.getAttribute('filled-successfully'))
        .forEach(elem => {
            chessVariantsArr.forEach(str => addDropdownItem(elem, str));

            elem.setAttribute('filled-successfully', true);
            elem.querySelector('input').removeAttribute('disabled');
        });
}

function fillTextToSpeechVoices() {
    const waitForTTSVoices = setInterval(() => {
        const ttsVoices = GET_TTS_VOICES();

        if(!ttsVoices?.length) return;

        ttsVoices.forEach(x => addDropdownItem(ttsNameDropdownElem, x));

        clearInterval(waitForTTSVoices);
    }, 100);
}

function initializeFloatyButtons() {
    const { dialog: activityLogDialog, launcher: activityLogLauncher } = getActivityLogElements();

    if(activityLogDialog && activityLogDialog.parentElement !== document.body) {
        document.body.appendChild(activityLogDialog);
    }

    const floatyDialogs = [...document.querySelectorAll('.floaty-wrapper > dialog')];

    if(activityLogDialog) floatyDialogs.push(activityLogDialog);

    floatyDialogs.forEach(floatyDialog => {
        // Explicit dialog links keep working when launchers move out of the wrapper.
        const btn = document.querySelector(`.open-floaty-btn[aria-controls~="${CSS.escape(floatyDialog.id)}"]`)
            || (floatyDialog.id === 'log-floaty'
            ? activityLogLauncher
            : floatyDialog.parentElement.querySelector('.open-floaty-btn'));
        const closeBtn = floatyDialog.querySelector('.floaty-close-btn');
        const activityLogOpenKey = 'acas.activity-log.open';
        const isDesktopActivityLog = dialog => dialog.id === 'log-floaty'
            && window.matchMedia('(min-width: 768px) and (any-pointer: fine)').matches;

        function rememberActivityLogOpenState(isOpen) {
            if(floatyDialog.id !== 'log-floaty') return;
            try {
                localStorage.setItem(activityLogOpenKey, String(isOpen));
            } catch(error) {
                console.error('Activity log open state could not be saved.', error);
            }
        }

        function updatePageScrollLock() {
            const hasModalDialog = [...document.querySelectorAll('dialog[open]')]
                .some(dialog => !isDesktopActivityLog(dialog));
            document.body.style.overflow = hasModalDialog ? 'hidden' : '';
        }

        function open() {
            if(isDesktopActivityLog(floatyDialog)) {
                rememberActivityLogOpenState(true);
                floatyDialog.show();
                return;
            }
            floatyDialog.showModal();
            document.body.style.overflow = 'hidden';
        }

        function close() {
            floatyDialog.close();
            if(floatyDialog.id === 'log-floaty') rememberActivityLogOpenState(false);
            updatePageScrollLock();
        }

        // The graph editor now opens through setting shortcuts, without a launcher.
        if(btn) btn.onclick = () => (floatyDialog.open ? close() : open());
        if(closeBtn) closeBtn.onclick = () => close();
        if(floatyDialog.id === 'log-floaty') {
            floatyDialog.addEventListener('close', () => rememberActivityLogOpenState(false));
        }

        floatyDialog.onclick = (e) => {
            const selection = window.getSelection().toString();
            if(floatyDialog.id === 'log-floaty') {
                return;
            }
            if(!selection && e.target === floatyDialog) close();
        };

        const observer = new MutationObserver(() => {
            if(!floatyDialog.open || isDesktopActivityLog(floatyDialog)) {
                // A setting shortcut can stack the graph above another modal.
                updatePageScrollLock();
            }
        });
        observer.observe(floatyDialog, { attributes: true, attributeFilter: ['open'] });

        if(isDesktopActivityLog(floatyDialog)) {
            try {
                if(localStorage.getItem(activityLogOpenKey) === 'true') open();
            } catch(error) {
                console.error('Activity log open state could not be restored.', error);
            }
        }
    });
}

async function updateUserscriptInfoText() {
    const GM_info = typeof USERSCRIPT?.getInfo === 'function'
        ? await USERSCRIPT?.getInfo()
        : USERSCRIPT?.GM_info;

    if(userscriptInfoElem && typeof USERSCRIPT === 'object' && GM_info) {
        const platform = GM_info?.platform || GM_info?.userAgentData || { 'platform': 'Unknown' };
    
        const platformData = OBJECT_TO_STRING(platform);
        const userscriptManagerData = [GM_info?.scriptHandler, GM_info?.version]?.join(' ');
        const userscriptData = [GM_info?.script?.author, GM_info?.script?.version]?.join(' ');
    
        document.title = `A.C.A.S (Using ${userscriptData})`;
    
        if(GM_info?.script?.version && IS_BELOW_VERSION(GM_info?.script?.version, USERSCRIPT_MIN_VERSION)) {
            const warningText = TRANS_OBJ?.oldUserscriptWarning ?? 'You are using an outdated or incompatible version of A.C.A.S. Please update the userscript.';
            updateYourUserscriptElem.textContent = warningText;
            updateYourUserscriptElem.classList.remove('hidden');
            toast.warning(warningText, Infinity);
        }
        
        const managerName = GM_info?.scriptHandler;
        const managerWarningKey = 'acasOtherUserscriptManagerWarned';

        if(managerName && !/tampermonkey/i.test(managerName)) {
            try {
                if(!localStorage.getItem(managerWarningKey)) {
                    localStorage.setItem(managerWarningKey, 'true');
                    toast.warning(`${TRANS_OBJ?.otherUserscriptManagerWarning ?? 'Tampermonkey is highly recommended for the best experience. Other options might work, but there are no guarantees.'} (${managerName})`, 30000);
                }
            } catch(error) {
                console.error('Userscript manager warning state could not be saved.', error);
            }
        }

        userscriptInfoElem.innerText = ['System Information', platformData, userscriptManagerData, userscriptData, Date.now()].join(' | ');
    } else {
        userscriptInfoElem?.remove();
    }
}

async function initializeBackgroundAppearance() {
    // Restore these before revealing the page, not in the later profile/settings loop.
    const keys = ['themeColorHex', 'backgroundTextureClass', 'customBackgroundBlur', 'customBackgroundDim'];
    const inputs = [themeColorInput, backgroundTextureInput, customBackgroundBlurInput, customBackgroundDimInput];
    const values = await Promise.all(keys.map(key => GET_GM_CFG_BASE_VALUE(key, false, false)));

    inputs.forEach((input, index) => {
        if(input) setInputValue(input, values[index] ?? input.dataset.defaultValue);
    });

    if(inputs[0]) setThemeColorHex(getInputValue(inputs[0]));
    if(inputs[1]) {
        const texture = getInputValue(inputs[1]);
        acasInstanceContainer.className = texture;
        updateCustomBackgroundControls(texture);
    }
    if(inputs[2]) setCustomBackgroundBlur(getInputValue(inputs[2]));
    if(inputs[3]) setCustomBackgroundDim(getInputValue(inputs[3]));
}

function updateSabRequiringElems() {
    if(window?.SharedArrayBuffer)
        [...document.querySelectorAll('.requires-sab')].forEach(x => x.classList.remove('requires-sab'));
}

export async function initGUI() {
    if(initialized) return;

    await queueConfigUpdate(config => {
        removeOldExternalEngineSettings(config);
        migrateHintSettings(config);
        migrateRenderingSettings(config);
        migrateFeedbackSettings(config);
        migratePipSettings(config);
        migrateSuggestionMixSettings(config);
        migrateFutureMoveSettings(config);
        migrateLegacyPenaSettings(config);
    });
    migrateLegacyPenaStorage();

    initializeBackgroundGrain();
    initializeStarfield();
    setupSettingsContainerHoverRecovery();
    setupSettingsHeaderBackground();

    const storedThemeColor = localStorage.getItem(THEME_COLOR_STORAGE_KEY);
    const defaultInstanceSize = 500;

    if(storedThemeColor) setThemeColorHex(storedThemeColor);
    if(!localStorage.getItem(BOARD_SIZE_MODIFIER_KEY)) localStorage.setItem(BOARD_SIZE_MODIFIER_KEY, 1);
    if(!localStorage.getItem(INSTANCE_SIZE_KEY)) localStorage.setItem(INSTANCE_SIZE_KEY, defaultInstanceSize);

    setInterval(() => incrementUserUsageStat(MINUTES_USED_STORAGE_KEY, 1), 60000);

    importSettingsBtn.onclick = importSettings;
    exportSettingsBtn.onclick = exportSettings;
    resetSettingsBtn.onclick = resetSettings;

    settingsNavbarGlobalElem.onclick = () => toggleSelectedNavbarItem(settingsNavbarGlobalElem);
    decreaseInstanceSizeBtn.onclick = () => { changeBoardSizeModifier(-0.1); }
    increaseInstanceSizeBtn.onclick = () => { changeBoardSizeModifier(0.1); }
    seeSupportedSitesBtn.onclick = () => { noInstancesSitesElem.classList.toggle('hidden'); }
    initializeScreenBoard();
    initializeLocalPlay();
    addNewProfileBtn.onclick = () => {
        createNewProfile().catch(error => console.error('Could not create profile:', error));
    }
    beggingFloaty.onclick = e => {
        if(e.target === beggingFloaty) beggingFloaty.close();
    };
    profileListContainerElem.addEventListener('wheel', (e) => {
        if(Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
            e.preventDefault();
            profileListContainerElem.scrollLeft += e.deltaY;
        }
    });

    guiBroadcastChannel.onmessage = async e => {
        const msg = e.data;

        const type = msg.type;
        const data = msg.data;

        switch(type) {
            case 'profilesChanged':
                await fillProfileTabs();
                break;
            case 'settingSave':
                if(data?.key === CONCEAL_ASSISTANCE_ACTIVE_KEY)
                    await SET_CONCEAL_ASSISTANCE(data.value, false);
                else if(data?.key === CONCEAL_ASSISTANCE_DELAY_KEY || data?.key === 'moveDisplayDelay')
                    await RUN_CONCEAL_ASSISTANCE_AUTO_DELAY();
                break;
            case 'updateChessVariants':
                fillChessVariantDropdowns(data);
                break;
        }
    };

    initializeFloatyButtons();
    initializeHintPieceFilters();
    initializeActivityLog();
    initializeDynamicSettings();
    initializeInputElems();
    initializeSuggestionMix();
    initializeLc0Weights();
    initializeMaia3Models();
    initializePenaSettings();
    initializePena();
    initializeAppearanceTranslations();

    const customBackgroundReady = initializeCustomBackground();

    await initializeBackgroundAppearance();
    initializeWebhookTemplateEditor();
    initializePolyglotBookLoader();
    initializePersonalityLoader();
    initializeDropdowns();

    let compactHeaderLockedUntil = 0;
    const syncMobileHeader = () => {
        if(performance.now() < compactHeaderLockedUntil) return;
        const y = window.scrollY || document.documentElement.scrollTop || 0;
        const isCompact = document.body.classList.contains('mobile-header-compact');
        const scrollable = document.documentElement.scrollHeight - window.innerHeight;
        if(!isCompact && y > 40 && scrollable > 70) {
            document.body.classList.add('mobile-header-compact');
            compactHeaderLockedUntil = performance.now() + 260;
        } else if(isCompact && y <= 4) {
            document.body.classList.remove('mobile-header-compact');
            compactHeaderLockedUntil = performance.now() + 260;
        }
    };
    window.addEventListener('scroll', syncMobileHeader, { passive: true });
    syncMobileHeader();

    monitorInstances();
    monitorInstanceTabs();

    await fillProfileTabs();
    fillTextToSpeechVoices();

    updateSabRequiringElems();
    updateUserUsageStats();
    updateUserscriptInfoText();

    CREATE_INPUT_LISTENER(
        'instanceRestart',
        await GET_GM_CFG_VALUE('instanceRestartTriggerCode'),
        FORCE_CLOSE_ALL_INSTANCES
    );

    CREATE_INPUT_LISTENER(
        'concealAssistance',
        await GET_GM_CFG_VALUE('concealAssistanceTriggerCode'),
        TOGGLE_CONCEAL_ASSISTANCE
    );

    if(acasInstanceContainer.classList.contains('custom-image-texture')) await customBackgroundReady;

    await waitForBackgroundImages(acasInstanceContainer, settingContainerElem);

    initialized = true;
}