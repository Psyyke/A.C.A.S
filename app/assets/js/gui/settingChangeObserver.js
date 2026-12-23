import { acasInstanceContainer, ttsNameDropdownElem, ttsSpeedRangeElem, chessVariantDropdown, enemyEloInputContainer,
  engineEloInput, lc0WeightDropdown, chess960Checkbox, advancedEloEnableInput, normalEloInput, basicAdvancedSettingsPanel,
  chessEngineInput, engineNodesInput, advancedEloDepthInput, dynamicSettingsContainer,
  learningPvAnimationInput, pipBoardInput, stopAnimationSettingElem, learningModeInput, learningHintsContainerElem,
  reverseSideInput } from './elementDeclarations.js';
import { connectAcasToServer, disconnectAcasFromServer } from '../AcasWebSocketClient.js';
import { ensureOneDynamicEngineSettingVisible } from './dynamicEngineOptions.js';
import { setIsExternalEngineSettingActive } from './externalEngine.js';
import { setProfileBubbleStatus } from './profiles.js';
import { syncPictureInPicture } from './pip.js';
import { setMediaKeepAliveEnabled } from './media.js';
import { getInputValue } from './domInputs.js';
import { setThemeColorHex } from '../gui.js';
import { isLc0Engine } from '../instance/lc0Engines.js';
import { updateCustomBackgroundControls, setCustomBackgroundBlur, setCustomBackgroundDim } from './customBackground.js';
import { maiaLearningWarning } from '../misc/feedbackText.js';
import { applyScreenOnlySettingAvailability } from './screenOnlyMode.js';

const processedValues = new WeakMap();

function updateSearchModeControls() {
    const enabled = advancedEloEnableInput.checked;
    const mode = document.querySelector('input[data-key="advancedSearchMode"]')?.value || 'standard';
    const states = {
        advancedSearchMode: !enabled,
        advancedSearchMovetime: !enabled || mode !== 'movetime',
        advancedEloDepth: !enabled || mode !== 'standard',
        engineNodes: !enabled || mode !== 'standard',
        maxMovetime: enabled && mode === 'movetime'
    };
    for(const [key, disabled] of Object.entries(states)) {
        const scope = key === 'engineNodes' ? basicAdvancedSettingsPanel : document;
        const input = scope.querySelector(`input[data-key="${key}"]`);
        const setting = input?.closest('.custom-input');
        if(!setting) continue;
        input.disabled = disabled;
        setting.inert = disabled;
        setting.classList.toggle('blurred', !enabled && basicAdvancedSettingsPanel.contains(setting));
        input.classList.toggle('blurred', disabled);
        setting.setAttribute('aria-disabled', String(disabled));
    }
}

function setAdvancedEloCheckboxChecked(isChecked, persist) {
    const isUsingExternalEngine = IS_EXTERNAL_ENGINE_SETTING_ACTIVE[SETTING_FILTER_OBJ.profileID];

    if(isUsingExternalEngine) return;

    const shouldDispatchEvent = advancedEloEnableInput.checked !== isChecked;

    advancedEloEnableInput.checked = isChecked;
    advancedEloEnableInput.disabled = true;

    if(shouldDispatchEvent && persist) {
        advancedEloEnableInput.dispatchEvent(new Event('change', { bubbles: true }));
    }
}

export function runSettingChangeObserver(inputElem, delayMs = 0, wasCalledByUpdateLoop) {
    const scheduledFilter = { ...SETTING_FILTER_OBJ };

    setTimeout(async () => {
    // The update loop for the newly selected profile runs its own observers.
    if(Object.keys(scheduledFilter).some(key => scheduledFilter[key] !== SETTING_FILTER_OBJ[key])) return;

    const value = getInputValue(inputElem);
    const valueExists = typeof value === 'boolean' || value;
    const alreadyProcessed = processedValues.get(inputElem) === value;

    if(['learningMode', 'chessEngine', 'useExternalChessEngine'].includes(inputElem.dataset.key)) {
        const maiaLearning = learningModeInput?.checked && ['maia2', 'maia3'].includes(chessEngineInput?.value)
            && !IS_EXTERNAL_ENGINE_SETTING_ACTIVE[SETTING_FILTER_OBJ.profileID];

        if(maiaLearning && !wasCalledByUpdateLoop && !alreadyProcessed) {
            toast.warning(maiaLearningWarning(), 12000);
        }
    }

    switch(inputElem.dataset.key) {
        case 'showFutureMoves': {
            ['futureMoveCount', 'futureMovesOnHover'].forEach(key => {
                const input = document.querySelector(`input[data-key="${key}"]`);
                const setting = input?.closest('.custom-input');
                if(!setting) return;
                input.disabled = !value;
                setting.inert = !value;
                setting.classList.toggle('disabled-input', !value);
                setting.setAttribute('aria-disabled', String(!value));
            });
            break;
        }
        case 'isUserscriptGhost': {
            const input = document.querySelector('input[data-key="displayMovesOnExternalSite"]');
            const setting = input?.closest('.custom-input');
            if(setting) {
                input.disabled = Boolean(value);
                setting.inert = Boolean(value);
                setting.setAttribute('aria-disabled', String(Boolean(value)));
                applyScreenOnlySettingAvailability(input);
            }
            break;
        }
        case 'pipBoard':
        case 'learningPvAnimation':
        case 'learningPvAnimationStopOnEnemyMove':
        case 'learningMode':
        case 'feedbackInPip':
        case 'feedbackMoveCounts':
        case 'enableMoveRatings':
        case 'enableEnemyFeedback': {
            const learningMode = Boolean(learningModeInput?.checked);
            const learningBoard = learningMode && pipBoardInput?.checked;
            document.dispatchEvent(new CustomEvent('acas-learning-mode-state', { detail: { active: learningMode } }));

            if(learningModeInput) {
                learningModeInput.disabled = false;
                const toggle = learningModeInput.closest('.custom-input');
                toggle.inert = false;
                toggle.setAttribute('aria-disabled', 'false');
            }

            [
                [learningPvAnimationInput, !learningBoard],
                [stopAnimationSettingElem?.querySelector('input'), !learningBoard || !learningPvAnimationInput?.checked]
            ].forEach(([input, disabled]) => {
                const setting = input?.closest('.custom-input');
                if(!setting) return;

                setting.inert = disabled;
                setting.setAttribute('aria-disabled', String(disabled));
                input.disabled = disabled;
            });

            const feedbackDisabled = learningMode || !['enableMoveRatings', 'enableEnemyFeedback']
                .some(key => document.querySelector(`#feedback-floaty input[data-key="${key}"]`)?.checked);

            // Keep Learning Mode interactive so it can always be turned off.
            // Only move feedback is overridden while learning mode is active.
            document.querySelectorAll('#feedback-floaty .move-feedback-settings')
                .forEach(setting => {
                    setting.inert = Boolean(learningMode);
                    setting.setAttribute('aria-disabled', String(Boolean(learningMode)));
                    setting.querySelectorAll('input').forEach(input => { input.disabled = Boolean(learningMode); });
                });

            ['feedbackInPip', 'feedbackMoveCounts', 'feedbackEmojis', 'feedbackOnExternalSite', 'feedbackEngineDepth'].forEach(key => {
                const input = document.querySelector(`#feedback-floaty input[data-key="${key}"]`);
                if(!input) return;

                const setting = input.closest('.custom-input');
                const disabled = feedbackDisabled || key === 'feedbackMoveCounts'
                    && !document.querySelector('#feedback-floaty input[data-key="feedbackInPip"]')?.checked;
                setting.inert = disabled;
                setting.setAttribute('aria-disabled', String(disabled));
                input.disabled = disabled;
            });

            if(inputElem.dataset.key === 'pipBoard' && !alreadyProcessed) window.REFRESH_PIP_DISPLAY?.();

            break;
        }
        case 'chessFont': {
            const container = learningHintsContainerElem;
            const font = FORMAT_CHESS_FONT(value);

            ['staunty', 'merida', 'cburnett', 'letters'].forEach(name =>
                container?.classList.toggle(name, name === font));
            break;
        }
        case 'themeColorHex':
            setThemeColorHex(value);
            console.log('[Setting Handler] Set theme color to', value || 'nothing');

            break;
        case 'boardColorHex':
        case 'boardColorHex2': {
            const light = document.querySelector('input[data-key="boardColorHex"]').value;
            const dark = document.querySelector('input[data-key="boardColorHex2"]').value;
            const squares = Array.from({ length: 64 }, (_, i) =>
                `<rect x="${i % 8}" y="${Math.floor(i / 8)}" width="1" height="1" fill="${(i % 8 + Math.floor(i / 8)) % 2 ? dark : light}"/>`).join('');
            const image = encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" shape-rendering="crispEdges">${squares}</svg>`);
            ADD_STYLES_TO_DOC(`cg-board {
                background-color: ${light} !important;
                background-image: url("data:image/svg+xml,${image}") !important;
            }`, 'boardColorHexCss');

            break;
        }
        case 'backgroundTextureClass':
            acasInstanceContainer.className = value;
            updateCustomBackgroundControls(value);

            console.log('[Setting Handler] Set background texture to', value || 'nothing');

            break;
        case 'customBackgroundBlur':
            setCustomBackgroundBlur(value);

            break;
        case 'customBackgroundDim':
            setCustomBackgroundDim(value);

            break;
        case 'ttsVoiceEnabled':
        case 'ttsAnnounceEnemyMoves':
        case 'ttsAnnounceEvaluation':
        case 'ttsTranslateAudio': {
            const disabled = !['ttsVoiceEnabled', 'ttsAnnounceEnemyMoves', 'ttsAnnounceEvaluation']
                .some(key => document.querySelector(`input[data-key="${key}"]`)?.checked);
            const translationSetting = document.querySelector('input[data-key="ttsTranslateAudio"]')?.closest('.custom-input');
            for(const setting of [ttsNameDropdownElem, ttsSpeedRangeElem, translationSetting]) {
                if(!setting) continue;
                setting.classList.toggle('disabled-input', disabled);
                setting.setAttribute('aria-disabled', String(disabled));
                setting.querySelectorAll('input').forEach(input => { input.disabled = disabled; });
            }
            break;
        }
        case 'mediaKeepAlive':
            setMediaKeepAliveEnabled(value);
            break;
        case 'chessEngine':
            const eloInput = engineEloInput.querySelector('input[data-key="engineElo"]');
            const futureMovesContainer = document.querySelector('input[data-key="showFutureMoves"]')
                ?.closest('.input-combination-box');
            const isMaiaEngine = value && value.includes('maia');
            const isFusionEngine = value === 'acas-fusion';
            const enginesWithoutAdvancedElo = ['maia2', 'maia3'];
            const isExternal = IS_EXTERNAL_ENGINE_SETTING_ACTIVE[SETTING_FILTER_OBJ.profileID];
            document.getElementById('maia3-models')?.classList.toggle('hidden', isExternal || value !== 'maia3');

            eloInput.classList.toggle('hidden', !isExternal && isLc0Engine(value));
            ensureOneDynamicEngineSettingVisible();

            if(isExternal) {
                chess960Checkbox.classList.remove('hidden');
                enemyEloInputContainer.classList.add('hidden');
                lc0WeightDropdown.classList.add('hidden');
                document.getElementById('modern-lc0-weights')?.classList.add('hidden');

                break;
            }

            if(value !== 'fairy-stockfish-nnue-wasm') chessVariantDropdown.classList.add('hidden');
            else chessVariantDropdown.classList.remove('hidden');

            if(isMaiaEngine || isFusionEngine) {
                chess960Checkbox.classList.add('hidden');
                enemyEloInputContainer.classList.remove('hidden');
                futureMovesContainer?.classList?.toggle('disabled', isMaiaEngine);
            } else {
                chess960Checkbox.classList.remove('hidden');
                enemyEloInputContainer.classList.add('hidden');
                futureMovesContainer?.classList?.remove('disabled');
            }

            if(isLc0Engine(value)) {
                eloInput.classList.add('disable-elo');
                lc0WeightDropdown.classList.toggle('hidden', value !== 'lc0');
                document.getElementById('modern-lc0-weights')?.classList.toggle('hidden', value === 'lc0');
                chess960Checkbox.classList.toggle('hidden', value === 'lc0');
                
                setAdvancedEloCheckboxChecked(true, !wasCalledByUpdateLoop);
            } else {
                eloInput.classList.remove('disable-elo');
                lc0WeightDropdown.classList.add('hidden');
                document.getElementById('modern-lc0-weights')?.classList.add('hidden');
            }

            if(enginesWithoutAdvancedElo.includes(value)) {
                setAdvancedEloCheckboxChecked(false, !wasCalledByUpdateLoop);
                normalEloInput.removeAttribute('disabled');
            } else if(!isLc0Engine(value)) {
                advancedEloEnableInput.removeAttribute('disabled');
            }

            break;
        case 'externalChessEngine':
            ensureOneDynamicEngineSettingVisible();

            break;
        case 'useExternalChessEngine':
            window.useExternalEngine = value;
            setIsExternalEngineSettingActive(value);
            ensureOneDynamicEngineSettingVisible();

            if(value) advancedEloEnableInput.removeAttribute('disabled');

            if(Object.values(IS_EXTERNAL_ENGINE_SETTING_ACTIVE).some(Boolean)) connectAcasToServer();
            else disconnectAcasFromServer();

            if(!wasCalledByUpdateLoop) {
                // Built-in engines can force Advanced Elo on screen, so restore the saved choice before reapplying them.
                const savedAdvancedElo = await GET_GM_CFG_BASE_VALUE('enableAdvancedElo', scheduledFilter.instanceID, scheduledFilter.profileID);
                if(Object.keys(scheduledFilter).some(key => scheduledFilter[key] !== SETTING_FILTER_OBJ[key])) return;
                advancedEloEnableInput.checked = Boolean(savedAdvancedElo);
                runSettingChangeObserver(chessEngineInput, 0, true);
                runSettingChangeObserver(advancedEloEnableInput, 0, true);
            }

            break;
        case 'pip':
        case 'pipSharedBoard':
        case 'pipEval':
        case 'pipQuality':
        case 'pipSan':
            if(!alreadyProcessed) await syncPictureInPicture();

            break;
        case 'alwaysMyTurn':
            const inputValue = reverseSideInput;

            if(value || window.ACAS_SCREENSHARE_ONLY) inputValue.removeAttribute('disabled');
            else inputValue.setAttribute('disabled', 'true');

            break;
        case 'enableAdvancedElo':
            if(!normalEloInput) return;

            const incompatibleSettingKeys = [
                'moveSuggestionAmount',
                'useChess960',
                'chessVariant',
                'engineElo',
                'engineEnemyElo'
            ];

            const processIncompatibleSettings = isIncompatible => {
                incompatibleSettingKeys.forEach(key => {
                    const inputValue = document.querySelector(`input[data-key="${key}"]`);
                    if(!inputValue) return;

                    if(isIncompatible)
                        inputValue.setAttribute('disabled', 'true');
                    else
                        inputValue.removeAttribute('disabled');
                });
            }

            if(value)  {
                dynamicSettingsContainer.classList.remove('blurred');
                basicAdvancedSettingsPanel
                    .querySelectorAll('.custom-input')
                    .forEach(elem => elem.classList.remove('blurred'));
            }
            else {
                dynamicSettingsContainer.classList.add('blurred');
                basicAdvancedSettingsPanel
                    .querySelectorAll('.custom-input')
                    .forEach(elem => elem.classList.add('blurred'));
            }

            processIncompatibleSettings(value);
            updateSearchModeControls();

            break;
        case 'advancedSearchMode':
            updateSearchModeControls();
            break;
        case 'engineEnabled':
            if(!value) setProfileBubbleStatus('disabled', SETTING_FILTER_OBJ?.profileID, 'User disabled engine.');
            else setProfileBubbleStatus('idle', SETTING_FILTER_OBJ?.profileID, 'Idle, the engine was just started.');

            break;
        case 'instanceRestartTriggerCode':
            CREATE_INPUT_LISTENER(
                'instanceRestart',
                value,
                FORCE_CLOSE_ALL_INSTANCES
            );

            window.AcasInstances.forEach(({ instance }) => {
                if(!alreadyProcessed && !instance?.instanceClosed)
                    instance?.CommLink?.commands?.updateRestartListener?.(value);
            });

            break;
        case 'concealAssistanceTriggerCode':
            CREATE_INPUT_LISTENER(
                'concealAssistance',
                value,
                TOGGLE_CONCEAL_ASSISTANCE
            );

            window.AcasInstances.forEach(({ instance }) => {
                if(!alreadyProcessed && !instance?.instanceClosed)
                    instance?.CommLink?.commands?.updateConcealAssistanceListener?.(value);
            });

            break;
        case 'concealAssistanceActive':
            if(wasCalledByUpdateLoop) await SYNC_ASSISTANCE_CONCEALMENT();
            else await SET_CONCEAL_ASSISTANCE(value, false);
            break;
        case 'concealAssistanceAutoDelayMs':
        case 'moveDisplayDelay':
            await RUN_CONCEAL_ASSISTANCE_AUTO_DELAY();
            break;
        case 'engineNodes':
            if(value === '0') {
                engineNodesInput.parentElement.style.opacity = '0.3';
                advancedEloDepthInput.parentElement.style.opacity = '1';
            } else {
                engineNodesInput.parentElement.style.opacity = '1';
                advancedEloDepthInput.parentElement.style.opacity = '0.3';
            }

            break;
    }

    applyScreenOnlySettingAvailability(inputElem);
    if(window.ACAS_SCREENSHARE_ONLY) {
        applyScreenOnlySettingAvailability(document.querySelector('[data-key="feedbackOnExternalSite"]'));
    }
    processedValues.set(inputElem, value);
}, delayMs); }