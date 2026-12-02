// Independence mode: the server reads the screen and runs one engine by itself, without the GUI.
const independentReady = (() => {
    const api = window.independentAPI;
    const modeInput = document.getElementById('server-independence');
    const dialog = document.getElementById('engineSettingsDialog');
    const useInput = document.getElementById('engineSettingsUse');
    const searchMode = document.getElementById('engineSettingsMode');
    const funnel = document.getElementById('engineSettingsFunnel');
    const hintDetail = document.getElementById('engineSettingsDetail');
    const settingInputs = [...dialog.querySelectorAll('[data-setting]')];
    const flagInputs = [...dialog.querySelectorAll('[data-flag]')];
    const weightInputs = [...dialog.querySelectorAll('[data-weight]')];
    const colorInputs = [...dialog.querySelectorAll('[data-color]')];
    const textInputs = [...dialog.querySelectorAll('[data-text-setting]')];
    const webhookTest = document.getElementById('engineSettingsTestWebhook');
    const webhookStatus = document.getElementById('engineSettingsWebhookStatus');
    const webhookUrl = document.getElementById('ind-webhookUrl');
    const webhookEnabled = document.getElementById('ind-webhookEnabled');
    const habitsInput = document.getElementById('engineSettingsHabits');
    const detailedInput = document.getElementById('engineSettingsDetailed');
    const fileButtons = [...dialog.querySelectorAll('[data-file]')];
    const clearButtons = [...dialog.querySelectorAll('[data-clear-file]')];
    const shortcutButtons = [...dialog.querySelectorAll('[data-shortcut]')];
    const optionsStatus = document.getElementById('engineOptionsStatus');
    const optionsList = document.getElementById('engineOptionsList');
    const resetButton = document.getElementById('engineSettingsReset');
    const hiddenNotice = document.getElementById('independent-hidden-notice');
    let pendingEdits = 0;
    let enabled = false;
    let modeBusy = false;
    let selectedId = null;
    let dialogEngineId = null;
    let dialogLoad = 0;
    let dialogSettings = null;
    let shortcuts = {};
    let capturing = null;
    let drawingsHidden = false;
    let concealKey = '';
    let visibilityRevision = 0;

    function refreshHiddenNotice() {
        const show = enabled && drawingsHidden && Boolean(concealKey);
        hiddenNotice.querySelector('p span').textContent = show ? t('hideShortcutHint', { key: keyName(concealKey) }) : '';
        if(show && !hiddenNotice.matches(':popover-open')) hiddenNotice.showPopover();
        else if(!show && hiddenNotice.matches(':popover-open')) hiddenNotice.hidePopover();
    }

    api.onVisibility(({ hidden, key }) => {
        visibilityRevision++;
        drawingsHidden = hidden;
        concealKey = key;
        refreshHiddenNotice();
    });
    document.addEventListener('toggle', event => {
        if(event.target instanceof HTMLDialogElement && event.newState === 'open' && hiddenNotice.matches(':popover-open')) {
            hiddenNotice.hidePopover();
            refreshHiddenNotice();
        }
    }, true);

    const fail = (error, key = 'independenceError') => {
        console.error('Independence mode:', error);
        toast.error(t(key), 5000);
    };

    async function disableResetDuring(request) {
        pendingEdits++;
        resetButton.disabled = true;
        try { return await request; }
        finally { resetButton.disabled = --pendingEdits > 0 || !dialogSettings; }
    }

    function markSelected() {
        engineUiGrid.querySelectorAll('.engine-card').forEach(card =>
            card.classList.toggle('independent-selected', enabled && card.dataset.engineId === selectedId));
    }

    async function refreshSelected() {
        selectedId = enabled ? await api.getEngine() : null;
        markSelected();
    }

    async function loadMode() {
        if(modeBusy) return;
        modeBusy = true;
        modeInput.disabled = true;
        try {
            enabled = await api.getMode() === true;
            document.body.classList.toggle('independent', enabled);
            modeInput.checked = enabled;
            refreshHiddenNotice();
            modeInput.disabled = false;
            await refreshSelected();
        } catch(error) { fail(error); }
        finally { modeBusy = false; }
    }

    modeInput.addEventListener('change', async () => {
        if(modeBusy) return;
        modeBusy = true;
        modeInput.disabled = true;
        try {
            enabled = await api.setMode(modeInput.checked) === true;
            document.body.classList.toggle('independent', enabled);
            refreshHiddenNotice();
            if(!enabled && dialog.open) dialog.close();
            await refreshSelected();
        } catch(error) {
            modeInput.checked = enabled;
            fail(error);
        } finally {
            modeBusy = false;
            modeInput.disabled = false;
        }
    });

    // Settings that cannot take effect with the current choices are disabled instead of silently ignored.
    // Each check returns the control in the way, or null when the setting can be used.
    const setting = key => dialog.querySelector(`[data-setting="${key}"]`);
    const file = kind => dialog.querySelector(`[data-file="${kind}"]`);
    const blockers = [];
    const REQUIREMENTS = {
        depth: current => current.searchMode !== 'standard' ? searchMode : current.nodes > 0 ? setting('nodes') : null,
        nodes: current => current.searchMode !== 'standard' ? searchMode : null,
        movetime: current => current.searchMode !== 'movetime' ? searchMode : null,
        onlyTop: current => current.searchMode === 'infinite' ? searchMode : null,
        preferBook: current => current.funnel !== 'all' ? funnel : !current.book ? file('book') : null,
        habits: current => current.funnel !== 'all' ? funnel : !(current.suggestions > 1) ? setting('suggestions')
            : !current.personality ? file('personality') : null,
        weights: current => current.funnel !== 'all' ? funnel : !(current.suggestions > 1) ? setting('suggestions')
            : current.habits ? habitsInput : null,
        personality: current => !(current.suggestions > 1) ? setting('suggestions') : null
    };

    function refreshControls() {
        const opacity = document.getElementById('engineSettingsOpacity');
        opacity.style.setProperty('--fill', `${(opacity.value - opacity.min) / (opacity.max - opacity.min) * 100}%`);
        const current = { searchMode: searchMode.value, funnel: funnel.value, book: dialogSettings?.book,
            personality: dialogSettings?.personality };
        settingInputs.forEach(input => { current[input.dataset.setting] = Number(input.value); });
        current.habits = habitsInput.checked && !REQUIREMENTS.habits(current);
        blockers.length = 0;
        dialog.querySelectorAll('[data-requires]').forEach(row => {
            const blocker = REQUIREMENTS[row.dataset.requires](current);
            if(blocker) blockers.push([row, blocker]);
            row.classList.toggle('unavailable', Boolean(blocker));
            row.querySelectorAll('input, select, button').forEach(control => { control.disabled = Boolean(blocker); });
        });
    }

    // Pressing a faded setting points at whatever is holding it back.
    dialog.addEventListener('pointerdown', event => {
        const row = event.target.closest?.('.unavailable');
        const blocker = blockers.find(([item]) => item === row)?.[1];
        if(!blocker) return;
        event.preventDefault();
        const target = blocker.closest('.server-settings-row, label') || blocker;
        target.scrollIntoView({ block: 'center', behavior: 'smooth' });
        target.classList.remove('blocker');
        void target.offsetWidth;
        target.classList.add('blocker');
    });
    dialog.addEventListener('animationend', event => event.target.classList.remove('blocker'));

    const fileName = file => file ? file.split(/[\\/]/).pop() : t('noFile');

    function fillFiles() {
        fileButtons.forEach(button => {
            const file = dialogSettings?.[button.dataset.file];
            button.textContent = fileName(file);
            button.title = file || '';
        });
        clearButtons.forEach(button => { button.hidden = !dialogSettings?.[button.dataset.clearFile]; });
    }

    function fillSettings(settings) {
        dialogSettings = settings;
        searchMode.value = settings.searchMode;
        funnel.value = settings.funnel;
        hintDetail.value = settings.hintDetail;
        settingInputs.forEach(input => { input.value = String(settings[input.dataset.setting]); });
        textInputs.forEach(input => { input.value = settings[input.dataset.textSetting] ?? input.dataset.default ?? ''; });
        flagInputs.forEach(input => { input.checked = settings[input.dataset.flag]; });
        weightInputs.forEach(input => { input.value = String(settings.weights[input.dataset.weight]); });
        colorInputs.forEach(input => { input.value = settings.colors[input.dataset.color]; });
        detailedInput.checked = settings.weights.alternative === 0;
        refreshWebhookStatus();
        showWeightMode();
        fillFiles();
        refreshControls();
    }

    function refreshWebhookStatus() {
        webhookUrl.required = webhookEnabled.checked;
        webhookStatus.textContent = webhookUrl.required && !webhookUrl.value
            ? `${t('webhookUrl')}: ${webhookUrl.validationMessage}` : '';
    }

    async function saveSettings() {
        const engineId = dialogEngineId;
        if(!engineId || !dialogSettings) return false;
        const invalid = [...settingInputs, ...textInputs].find(input => !input.disabled
            && !(input === webhookUrl && !input.value) && !input.checkValidity());
        if(invalid) {
            invalid.reportValidity();
            return false;
        }
        const raw = { ...dialogSettings, searchMode: searchMode.value, funnel: funnel.value,
            hintDetail: hintDetail.value, weights: {} };
        settingInputs.forEach(input => { raw[input.dataset.setting] = Number(input.value); });
        textInputs.forEach(input => { raw[input.dataset.textSetting] = input.value; });
        flagInputs.forEach(input => { raw[input.dataset.flag] = input.checked; });
        weightInputs.forEach(input => { raw.weights[input.dataset.weight] = Number(input.value); });
        raw.colors = Object.fromEntries(colorInputs.map(input => [input.dataset.color, input.value]));
        const total = Object.values(raw.weights).reduce((sum, value) => sum + value, 0);
        if(Object.values(raw.weights).some(value => !Number.isFinite(value) || value < 0 || value > 100)
            || Math.abs(total - 100) > 1e-6) {
            if(raw.funnel === 'all') toast.error(t('weightsError'), 4000);
            raw.weights = dialogSettings.weights;
        }
        try {
            const saved = await disableResetDuring(api.setSettings(engineId, raw));
            if(engineId === dialogEngineId) fillSettings(saved);
            return true;
        } catch {
            // Settings can contain a private webhook URL; never log IPC errors or payloads.
            toast.error(t('settingsSaveError'), 5000);
            return false;
        }
    }

    settingInputs.forEach(input => { input.required = true; });
    [searchMode, funnel, hintDetail, ...settingInputs, ...textInputs, ...flagInputs, ...colorInputs]
        .forEach(input => input.addEventListener('change', async () => {
            const load = dialogLoad;
            const saved = await saveSettings();
            if(load !== dialogLoad) return;
            if(!saved && input.type === 'checkbox' && dialogSettings)
                input.checked = dialogSettings[input.dataset.flag];
            refreshWebhookStatus();
        }));

    webhookTest.addEventListener('click', async () => {
        const engineId = dialogEngineId;
        const load = dialogLoad;
        if(!engineId || webhookTest.disabled) return;
        webhookTest.disabled = true;
        webhookStatus.textContent = t('working');
        try {
            if(!await saveSettings() || load !== dialogLoad) {
                if(load === dialogLoad) webhookStatus.textContent = '';
                return;
            }
            if(!webhookUrl.value) {
                webhookUrl.required = true;
                webhookStatus.textContent = `${t('webhookUrl')}: ${webhookUrl.validationMessage}`;
                webhookUrl.reportValidity();
                return;
            }
            const result = await api.testWebhook(engineId);
            if(load === dialogLoad) webhookStatus.textContent = t(result === false || result?.ok === false
                ? 'webhookTestError' : 'webhookTestSuccess');
        } catch {
            if(load === dialogLoad) webhookStatus.textContent = t('webhookTestError');
        } finally { webhookTest.disabled = false; }
    });

    // Editing one percentage spreads the rest over the other visible ones in proportion, like the GUI.
    function rebalanceWeights(input) {
        const value = input.valueAsNumber;
        if(!(value >= 0 && value <= 100)) {
            input.value = String(dialogSettings?.weights[input.dataset.weight] ?? 0);
            return;
        }
        const others = weightInputs.filter(other => other !== input && !other.closest('label').hidden);
        const total = others.reduce((sum, other) => sum + (Number(other.value) || 0), 0);
        const recipients = total ? others.filter(other => Number(other.value) > 0) : others.slice(0, 1);
        let remaining = 100 - value;
        const shares = recipients.map((other, index) => {
            const share = Math.max(0, Math.min(remaining, index === recipients.length - 1 ? remaining
                : Math.round((100 - value) * Number(other.value) / total * 100) / 100));
            remaining -= share;
            return Math.round(share * 1e10) / 1e10;
        });
        others.forEach(other => { other.value = '0'; });
        recipients.forEach((other, index) => { other.value = String(shares[index]); });
        void saveSettings();
    }

    weightInputs.forEach(input => input.addEventListener('change', () => rebalanceWeights(input)));
    [searchMode, funnel, habitsInput, ...settingInputs].forEach(input => input.addEventListener('input', refreshControls));

    // Simple mode splits moves into best and alternative. Alternative types split the rest by kind, like the GUI.
    function showWeightMode() {
        dialog.querySelectorAll('[data-weight-mode]').forEach(label => {
            label.hidden = label.dataset.weightMode !== (detailedInput.checked ? 'detailed' : 'simple');
        });
    }

    detailedInput.addEventListener('change', () => {
        const best = weightInputs.find(input => input.dataset.weight === 'best');
        const rest = detailedInput.checked ? 'secondary' : 'alternative';
        weightInputs.forEach(input => {
            if(input !== best) input.value = String(input.dataset.weight === rest ? 100 - Number(best.value) : 0);
        });
        showWeightMode();
        void saveSettings();
    });

    async function changeFile(button, pick) {
        const engineId = dialogEngineId;
        if(!engineId) return;
        button.disabled = true;
        try {
            const saved = await disableResetDuring(pick ? api.pickFile(engineId, button.dataset.file)
                : api.clearFile(engineId, button.dataset.clearFile));
            if(saved && engineId === dialogEngineId) fillSettings(saved);
        } catch(error) { fail(error, 'fileError'); }
        finally {
            button.disabled = false;
            refreshControls();
        }
    }

    fileButtons.forEach(button => button.addEventListener('click', () => changeFile(button, true)));
    clearButtons.forEach(button => button.addEventListener('click', () => changeFile(button, false)));

    const keyName = code => code ? code.replace(/^Key|^Digit/, '').replace(/^Arrow/, '') : t('noFile');

    function fillShortcuts() {
        shortcutButtons.forEach(button => {
            button.textContent = capturing === button ? t('pressKey') : keyName(shortcuts[button.dataset.shortcut]);
        });
    }

    async function loadShortcuts() {
        try { shortcuts = await api.getShortcuts(); }
        catch(error) { console.error('Shortcuts:', error); }
        fillShortcuts();
    }

    // Backspace or Delete clears a shortcut and Escape keeps the old one.
    dialog.addEventListener('keydown', async event => {
        if(!capturing || event.repeat) return;
        event.preventDefault();
        event.stopPropagation();
        const button = capturing;
        capturing = null;
        if(event.code !== 'Escape') {
            const code = ['Backspace', 'Delete'].includes(event.code) ? '' : event.code;
            try { shortcuts = await api.setShortcuts({ ...shortcuts, [button.dataset.shortcut]: code }); }
            catch(error) { fail(error); }
        }
        fillShortcuts();
    }, true);
    shortcutButtons.forEach(button => button.addEventListener('click', () => {
        capturing = capturing === button ? null : button;
        fillShortcuts();
    }));

    useInput.addEventListener('change', async () => {
        const engineId = dialogEngineId;
        if(!engineId || !useInput.checked) return;
        useInput.disabled = true;
        try {
            selectedId = (await api.selectEngine(engineId)).engineId;
            markSelected();
        } catch(error) {
            useInput.checked = false;
            useInput.disabled = false;
            fail(error);
        }
    });

    document.addEventListener('engine-card-start', async event => {
        if(!enabled) return;
        try {
            const result = await api.selectEngine(event.detail);
            selectedId = result.engineId;
            markSelected();
            if(result.alreadyActive) toast.message(t('engineAlreadyActive'), 4000);
        } catch(error) { fail(error); }
    });

    function optionControl(option, value) {
        let current = value ?? option.defaultValue;
        let control;
        const edit = async next => {
            if(await setOption(option.name, next, control)) current = next;
            else if(option.type === 'check') control.checked = String(current).toLowerCase() === 'true';
            else control.value = String(current ?? '');
        };
        if(option.type === 'button') {
            control = document.createElement('button');
            control.type = 'button';
            control.className = 'acas-fancy-button';
            control.textContent = option.name;
            control.addEventListener('click', () => setOption(option.name, null, control));
            return control;
        }
        if(option.type === 'check') {
            control = document.createElement('input');
            control.type = 'checkbox';
            control.checked = String(current).toLowerCase() === 'true';
            control.addEventListener('change', () => edit(control.checked));
            return control;
        }
        if(option.type === 'combo') {
            control = document.createElement('select');
            (option.vars ?? [String(current ?? '')]).forEach(item => control.add(new Option(item, item)));
            control.value = String(current ?? '');
        } else {
            control = document.createElement('input');
            if(option.type === 'spin') {
                control.type = 'number';
                control.step = '1';
                control.required = true;
                if(option.min !== undefined) control.min = String(option.min);
                if(option.max !== undefined) control.max = String(option.max);
            } else {
                control.type = 'text';
                control.maxLength = 1024;
                control.spellcheck = false;
            }
            control.value = String(current ?? '');
        }
        control.addEventListener('change', () => {
            if(option.type === 'spin' && !control.checkValidity()) return control.reportValidity();
            edit(option.type === 'spin' ? Number(control.value) : control.value);
        });
        return control;
    }

    async function setOption(name, value, control) {
        const engineId = dialogEngineId;
        if(!engineId) return;
        control.disabled = true;
        try { return await disableResetDuring(api.setOption(engineId, name, value)); }
        catch(error) { fail(error, 'engineOptionsError'); return false; }
        finally { if(engineId === dialogEngineId) control.disabled = false; }
    }

    // Same input types sit together, from the narrowest controls to the widest.
    const OPTION_ORDER = ['check', 'button', 'combo', 'spin', 'string'];
    const optionRank = option => OPTION_ORDER.includes(option.type) ? OPTION_ORDER.indexOf(option.type) : OPTION_ORDER.length;

    function renderOptions(options, values) {
        const sorted = [...options].sort((a, b) => optionRank(a) - optionRank(b));
        optionsList.replaceChildren(...sorted.map((option, index) => {
            const row = document.createElement('div');
            row.className = 'server-settings-row';
            const label = document.createElement('label');
            const control = optionControl(option, values[option.name]);
            label.textContent = option.name;
            if(option.type !== 'button') {
                control.id = `engineOption${index}`;
                label.htmlFor = control.id;
                row.append(label);
            }
            row.append(control);
            return row;
        }));
    }

    async function loadOptions(engineId, load) {
        optionsList.replaceChildren();
        optionsStatus.textContent = t('engineOptionsLoading');
        optionsStatus.hidden = false;
        try {
            const { options, values } = await api.getOptions(engineId);
            if(load !== dialogLoad) return;
            renderOptions(options, values);
            optionsStatus.hidden = true;
        } catch(error) {
            if(load !== dialogLoad) return;
            console.error('Engine options:', error);
            optionsStatus.textContent = t('engineOptionsError');
        }
    }

    async function openSettings(engineId) {
        const engine = savedEngines.find(item => item.engineId === engineId);
        if(!enabled || !engine) return;
        const load = ++dialogLoad;
        dialogEngineId = engineId;
        dialogSettings = null;
        webhookStatus.textContent = '';
        capturing = null;
        void loadShortcuts();
        useInput.checked = engineId === selectedId;
        useInput.disabled = useInput.checked;
        optionsList.replaceChildren();
        optionsStatus.textContent = t('engineOptionsLoading');
        optionsStatus.hidden = false;
        if(!dialog.open) dialog.showModal();
        try {
            const settings = await api.getSettings(engineId);
            if(load !== dialogLoad) return;
            fillSettings(settings);
            await loadOptions(engineId, load);
        } catch(error) {
            if(load !== dialogLoad) return;
            console.error('Engine options:', error);
            optionsStatus.textContent = t('engineOptionsError');
        }
    }

    async function resetSettings() {
        const engine = savedEngines.find(item => item.engineId === dialogEngineId);
        const load = dialogLoad;
        if(!engine) return;
        try {
            const confirmed = await AcasPrompt.confirm(t('resetEngineConfirm', { name: engine.title || engine.name }), t('resetEngineSettings'));
            if(!confirmed || load !== dialogLoad) return;
            dialog.inert = true;
            try {
                const settings = await api.resetSettings(engine.engineId);
                if(load !== dialogLoad) return;
                fillSettings(settings);
            } finally { dialog.inert = false; }
            await loadOptions(engine.engineId, load);
        } catch(error) { fail(error); }
    }

    resetButton.addEventListener('click', () => disableResetDuring(resetSettings()));
    document.getElementById('engineSettingsClose').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => {
        if(event.target !== dialog) return;
        const bounds = dialog.getBoundingClientRect();
        if(event.clientX < bounds.left || event.clientX > bounds.right ||
            event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
    });
    dialog.addEventListener('close', () => {
        const engineId = dialogEngineId;
        dialogEngineId = null;
        dialogSettings = null;
        capturing = null;
        dialogLoad++;
        optionsList.replaceChildren();
        if(engineId) api.release(engineId).catch(error => console.error('Engine release:', error));
    });

    document.addEventListener('engine-settings-open', event => void disableResetDuring(openSettings(event.detail)));
    document.addEventListener('server-language-changed', () => { fillFiles(); fillShortcuts(); refreshHiddenNotice(); });
    document.addEventListener('engine-grid-rendered', () => {
        if(enabled) refreshSelected().catch(error => console.error('Independence mode:', error));
    });
    document.getElementById('portSettingsBtn').addEventListener('click', () => void loadMode());
    return loadMode().then(async () => {
        if(!enabled) return;
        const revision = visibilityRevision;
        const [hidden, bindings] = await Promise.all([api.getHidden(), api.getShortcuts()]);
        if(revision !== visibilityRevision) return;
        drawingsHidden = hidden;
        concealKey = bindings.concealAssistance;
        refreshHiddenNotice();
    }).catch(error => console.error('Shortcuts:', error));
})();
