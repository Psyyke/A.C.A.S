function loadAsset(url, stylesheet = false) {
    return new Promise((resolve, reject) => {
        const element = document.createElement(stylesheet ? 'link' : 'script');
        if(stylesheet) {
            element.rel = 'stylesheet';
            element.href = url;
        } else element.src = url;
        element.onload = resolve;
        element.onerror = () => reject(new Error(`Could not load dynamic settings asset: ${url}`));
        (stylesheet ? document.head : document.body).append(element);
    });
}

export async function createIndependentDynamicSettings({ api, toast, saveCurve, getEngines }) {
    const assets = await api.getDynamicAssets();
    const shared = path => new URL(path, assets.root).href;
    await loadAsset(assets.core);
    await loadAsset(shared('app/assets/js/dynamicSettingsCore.js'));
    const [module] = await Promise.all([
        import(shared('app/assets/js/gui/dynamicSettingsEditor.js')),
        loadAsset(shared('app/assets/js/gui/dynamicSettingsTemplate.js')),
        loadAsset(shared('app/assets/css/dynamicSettings.css'), true),
        loadAsset(shared('assets/css/dynamic-setting-shortcuts.css'), true)
    ]);
    // Load native adaptations last, after the shared graph rules.
    await loadAsset(new URL('../css/dynamicSettings.css', import.meta.url).href, true);
    const dialog = document.getElementById('dynamic-settings-floaty');
    const settingsPanels = [document.getElementById('engineSettingsDialog'), document.getElementById('portSettingsDialog')];
    let activePanel = null;
    let pendingPanel = null;
    let liveTooltip = null;
    function hideLiveTooltip() {
        if(liveTooltip?.matches(':popover-open')) liveTooltip.hidePopover();
        liveTooltip = null;
    }
    function positionLiveTooltip() {
        if(!liveTooltip) return;
        if(liveTooltip.hidden) { hideLiveTooltip(); return; }
        const anchor = liveTooltip.previousElementSibling.getBoundingClientRect();
        const bounds = liveTooltip.getBoundingClientRect();
        const above = anchor.top - bounds.height - 6 >= 8;
        liveTooltip.dataset.placement = above ? 'above' : 'below';
        liveTooltip.style.left = `${Math.max(8, Math.min(innerWidth - bounds.width - 8,
            anchor.left + anchor.width / 2 - bounds.width / 2))}px`;
        liveTooltip.style.top = `${above ? anchor.top - bounds.height - 6 : anchor.bottom + 6}px`;
    }
    function showLiveTooltip(button) {
        const tooltip = button?.nextElementSibling;
        if(!tooltip?.classList.contains('dynamic-setting-live-value') || tooltip.hidden || button.disabled) return;
        if(liveTooltip !== tooltip) {
            hideLiveTooltip();
            tooltip.popover = 'manual';
            liveTooltip = tooltip;
            tooltip.showPopover();
        }
        positionLiveTooltip();
    }
    settingsPanels.forEach(settingsPanel => {
    settingsPanel.addEventListener('pointerover', event => {
        if(settingsPanel === activePanel) showLiveTooltip(event.target.closest('.dynamic-setting-shortcut'));
    });
    settingsPanel.addEventListener('pointerout', event => {
        const button = event.target.closest('.dynamic-setting-shortcut');
        if(button && !button.contains(event.relatedTarget) && !button.matches(':focus-visible')) hideLiveTooltip();
    });
    settingsPanel.addEventListener('focusin', event => {
        if(settingsPanel === activePanel) showLiveTooltip(event.target.closest('.dynamic-setting-shortcut'));
    });
    settingsPanel.addEventListener('focusout', hideLiveTooltip);
    settingsPanel.addEventListener('click', hideLiveTooltip, true);
    settingsPanel.addEventListener('close', hideLiveTooltip);
    settingsPanel.addEventListener('scroll', hideLiveTooltip, true);
    new MutationObserver(positionLiveTooltip).observe(settingsPanel, {
        subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden']
    });
    });
    window.addEventListener('resize', hideLiveTooltip);
    dialog.classList.add('prompt-dialog', 'server-settings', 'settings-panel');
    dialog.querySelector('.floaty-header').hidden = true;
    dialog.querySelector('.title p').remove();
    dialog.querySelectorAll('select > button').forEach(button => button.remove());
    dialog.querySelectorAll('.dynamic-graph-toolbar button').forEach(button => button.classList.add('acas-fancy-button'));
    dialog.querySelector('#dynamic-fullscreen-toggle').hidden = true;
    const toolbar = dialog.querySelector('.dynamic-graph-toolbar');
    const createActionPair = (kind, root = dialog) => {
        const group = document.createElement('span');
        group.className = 'independent-add-delete-actions';
        const add = root.querySelector(`#dynamic-add-${kind}`);
        const remove = root.querySelector(`#dynamic-delete-${kind}`);
        add.before(group);
        group.append(add, remove);
        remove.classList.add('independent-delete-button');
        return group;
    };
    const settingsGroup = document.createElement('div');
    settingsGroup.className = 'independent-curve-settings';
    settingsGroup.append(dialog.querySelector('.dynamic-setting-picker'), createActionPair('line'));
    const actionsGroup = document.createElement('div');
    actionsGroup.className = 'independent-curve-actions';
    const inspector = dialog.querySelector('.dynamic-point-inspector');
    inspector.querySelector('#dynamic-point-status').hidden = true;
    toolbar.querySelector('.dynamic-toolbar-separator').remove();
    actionsGroup.append(...toolbar.children);
    inspector.remove();
    createActionPair('point', actionsGroup);
    const zoomGroup = document.createElement('span');
    zoomGroup.className = 'independent-zoom-actions';
    const zoomOut = actionsGroup.querySelector('#dynamic-zoom-out');
    zoomOut.before(zoomGroup);
    zoomGroup.append(zoomOut, actionsGroup.querySelector('#dynamic-zoom-in'));
    const fullscreenToggle = actionsGroup.querySelector('#dynamic-fullscreen-toggle');
    const actionUnits = [...actionsGroup.children].filter(element => element !== fullscreenToggle);
    const interpolationControl = actionsGroup.querySelector('.dynamic-axis-control');
    actionUnits.forEach((element, index) => { element.dataset.actionIndex = index; });
    const primaryRow = document.createElement('div');
    primaryRow.className = 'independent-primary-row';
    primaryRow.append(settingsGroup, actionsGroup);
    const secondaryRow = document.createElement('div');
    secondaryRow.className = 'independent-secondary-row';
    const lowerActions = document.createElement('div');
    lowerActions.className = 'independent-lower-actions';
    const coordinatesRow = document.createElement('div');
    coordinatesRow.className = 'independent-coordinates-row';
    coordinatesRow.append(lowerActions, inspector);
    const legend = dialog.querySelector('#dynamic-lines-list');
    secondaryRow.append(legend, coordinatesRow);
    toolbar.append(primaryRow, secondaryRow, fullscreenToggle);
    toolbar.id = 'independent-dynamic-toolbar';
    const graphPanel = dialog.querySelector('.dynamic-graph-panel');
    const splitter = document.createElement('div');
    splitter.className = 'independent-graph-splitter';
    splitter.tabIndex = 0;
    splitter.setAttribute('role', 'separator');
    splitter.setAttribute('aria-orientation', 'horizontal');
    splitter.setAttribute('aria-labelledby', 'independent-dynamic-title');
    splitter.setAttribute('aria-controls', `${toolbar.id} dynamic-settings-graph`);
    toolbar.after(splitter);
    const toolbarBounds = () => ({
        min: 72,
        max: Math.max(72, graphPanel.clientHeight - splitter.offsetHeight
            - parseFloat(getComputedStyle(dialog.querySelector('.dynamic-graph-wrap')).minHeight))
    });
    const setToolbarHeight = height => {
        const { min, max } = toolbarBounds();
        graphPanel.style.setProperty('--independent-toolbar-height',
            `${Math.min(max, Math.max(min, height)) / graphPanel.clientHeight * 100}%`);
    };
    let toolbarDrag = null;
    const finishToolbarDrag = event => {
        if(!toolbarDrag || event?.pointerId !== undefined && event.pointerId !== toolbarDrag.pointerId) return;
        const { pointerId } = toolbarDrag;
        toolbarDrag = null;
        dialog.classList.remove('independent-graph-resizing');
        if(splitter.hasPointerCapture(pointerId)) splitter.releasePointerCapture(pointerId);
    };
    splitter.addEventListener('pointerdown', event => {
        if(event.button !== 0 || toolbarDrag) return;
        event.preventDefault();
        toolbarDrag = { pointerId: event.pointerId, y: event.clientY, height: toolbar.getBoundingClientRect().height };
        splitter.setPointerCapture(event.pointerId);
        dialog.classList.add('independent-graph-resizing');
    });
    splitter.addEventListener('pointermove', event => {
        if(event.pointerId === toolbarDrag?.pointerId) setToolbarHeight(toolbarDrag.height + event.clientY - toolbarDrag.y);
    });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(name => splitter.addEventListener(name, finishToolbarDrag));
    dialog.addEventListener('close', finishToolbarDrag);
    splitter.addEventListener('dblclick', () => graphPanel.style.removeProperty('--independent-toolbar-height'));
    splitter.addEventListener('keydown', event => {
        const { min, max } = toolbarBounds();
        const height = toolbar.getBoundingClientRect().height;
        const step = event.shiftKey ? 48 : 24;
        const values = { ArrowUp: height - step, ArrowDown: height + step, Home: min, End: max };
        if(!Object.hasOwn(values, event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        setToolbarHeight(values[event.key]);
    });
    const requiredWidth = group => {
        const children = [...group.children].filter(element => getComputedStyle(element).display !== 'none');
        return children.reduce((width, element) => width + element.getBoundingClientRect().width, 0)
            + Math.max(0, children.length - 1) * parseFloat(getComputedStyle(group).columnGap);
    };
    const updateToolbarLayout = () => {
        if(!dialog.open) return;
        const style = getComputedStyle(toolbar);
        const focused = document.activeElement;
        const stacked = style.display === 'grid';
        const wasStacked = interpolationControl.parentElement === settingsGroup;
        if(stacked && !wasStacked) settingsGroup.insertBefore(interpolationControl, settingsGroup.lastElementChild);
        else if(!stacked && wasStacked) lowerActions.append(interpolationControl);
        const units = stacked ? actionUnits.filter(unit => unit !== interpolationControl) : actionUnits;
        const available = toolbar.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const gap = parseFloat(style.columnGap);
        let used = requiredWidth(settingsGroup), count = 0;
        for(const unit of units) {
            const next = used + gap + unit.getBoundingClientRect().width;
            if(next > available) break;
            used = next;
            count++;
        }
        if(stacked !== wasStacked || toolbar.dataset.topActions !== String(count)) {
            actionsGroup.replaceChildren(...units.slice(0, count));
            lowerActions.replaceChildren(...units.slice(count));
            toolbar.dataset.topActions = String(count);
        }
        toolbar.classList.toggle('has-wrapped-actions', count < units.length);
        const inline = count === units.length && used + gap + requiredWidth(inspector) <= available;
        const parent = inline ? primaryRow : coordinatesRow;
        if(inspector.parentElement !== parent) {
            parent.append(inspector);
        }
        coordinatesRow.hidden = inline;
        if(focused?.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });
        toolbar.dataset.coordinates = inline ? 'inline' : 'below';
        const label = legend.querySelector('.dynamic-line-name');
        const legendWidth = Math.max(legend.getBoundingClientRect().width, legend.scrollWidth);
        const lowerWidth = units.slice(count).reduce((width, unit) => width + unit.getBoundingClientRect().width + gap, 0)
            + requiredWidth(inspector);
        const hideLegend = Boolean(label) && (legendWidth > available || !inline && legendWidth + gap + lowerWidth > available);
        legend.classList.toggle('is-overflowing', hideLegend);
        legend.inert = hideLegend;
        if(hideLegend) legend.setAttribute('aria-hidden', 'true');
        else legend.removeAttribute('aria-hidden');
        if(splitter.offsetHeight) {
            const { min, max } = toolbarBounds();
            for(const [name, height] of Object.entries({ min, max, now: toolbar.getBoundingClientRect().height })) {
                splitter.setAttribute(`aria-value${name}`, String(Math.round(height / graphPanel.clientHeight * 100)));
            }
        }
    };
    const toolbarObserver = new ResizeObserver(updateToolbarLayout);
    [toolbar, graphPanel, settingsGroup, inspector, legend, ...actionUnits].forEach(element => toolbarObserver.observe(element));
    dialog.addEventListener('change', () => requestAnimationFrame(updateToolbarLayout));
    document.addEventListener('acas-translations-updated', () => requestAnimationFrame(updateToolbarLayout));
    dialog.querySelector('#dynamic-variable-select').addEventListener('wheel', event => {
        if(event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
        const tabs = event.currentTarget;
        if(tabs.scrollWidth <= tabs.clientWidth) return;
        event.preventDefault();
        const delta = event.deltaY * (event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? tabs.clientWidth : 1);
        tabs.scrollLeft += document.documentElement.dir === 'rtl' ? -delta : delta;
    }, { passive: false });
    const filter = { instanceID: null, profileID: null };
    const profiles = new Map();
    const inputs = new Map();
    let contextRevision = 0;
    const engineContextRevisions = new Map();
    const contextVersion = engineId => `${contextRevision}:${engineContextRevisions.get(engineId) ?? 0}`;
    let engineLoad = 0;
    let catalog = {};
    const text = (key, fallback, values = {}) => {
        if(key === 'saveError') return catalog.dynamicSettings?.independentSaveError
            ?? 'Could not save this curve. Please try again.';
        if(key === 'evaluationHint') return catalog.dynamicSettings?.independentEvaluationHint
            ?? 'Your advantage in centipawns. Uses the previous completed score, applied when the position changes.';
        const labels = catalog.dynamicSettings ?? {};
        const nativeTemplates = {
            removeConfirm: `${labels.removeLine ?? 'Remove line'}: {setting} ({profile})?`,
            profileLines: '{setting} · {profile}',
            noLines: window.serverI18n.text('dynamicNoLines', { button: labels.addLine ?? '＋ Line' }),
            otherVariable: '{variable}: ',
            existingCurve: `${labels.curve ?? 'Curve'}: {variable}`
        };
        const template = nativeTemplates[key] ?? labels[key] ?? fallback;
        values = { profile: filter.instanceID, ...values };
        values.profile = profiles.get(values.profile)?.name ?? values.profile ?? '';
        return template.replace(/\{(\w+)\}/g, (match, name) => values[name] ?? match);
    };
    const nameFor = key => inputs.get(key)?.closest('.custom-input')
        ?.querySelector('.input-title')?.textContent?.trim() || (key ?? '').replace(/^uci:/, '');
    const ui = Object.fromEntries([...dialog.querySelectorAll('[id]')].map(element => [element.id, element]));
    const emptyContext = Object.fromEntries([...Object.keys(AppDynamicSettingsCore.variables), 'gameStart'].map(key => [key, null]));
    const setContext = (engineId, context) => editor.setContext(engineId, { ...emptyContext, ...context });
    const editor = module.createDynamicSettingsEditor({
        core: AppDynamicSettingsCore, graph: ui['dynamic-settings-graph'], ui, dialog, filter,
        dynamicSettingsBodyElem: dialog.querySelector('.dynamic-settings-body'),
        dynamicGraphPanelElem: ui['dynamic-graph-panel'], dynamicEvaluationTabElem: ui['dynamic-tab-evaluation'],
        profileName: value => value, profileLabel: value => profiles.get(value)?.name ?? value,
        contextForProfile: engineId => AppDynamicSettingsCore.getContext(engineId),
        shortcutRoot: '[data-dynamic-active="true"]', settingName: nameFor,
        scrollableVariableTabs: true, navigateExistingCurves: true, restrictToActiveProfile: true,
        coerceValue: (value, definition) => definition?.categorical ? value
            : value === 'true' ? true : value === 'false' ? false
            : String(value).trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : value,
        parseBounds: value => value.split(',').map(Number),
        text, translateVariable: (key, fallback) => text(key, fallback),
        channel: new BroadcastChannel('acas-independent-dynamic-settings'),
        toast,
        saveError: 'Could not save this curve. Please try again.',
        confirmRemoval: line => line && AcasPrompt.confirm(
            text('removeConfirm', 'Remove the dynamic curve for {setting}?', {
                setting: nameFor(line.key), profile: line.profile
            }),
            text('removeLine', 'Remove line')),
        async readProfiles(engineId) {
            if(!engineId) return [];
            const engines = engineId === 'board-rendering'
                ? [{ engineId, name: window.serverI18n.text('visionSettings') }] : getEngines();
            return Promise.all(engines.map(async engine => {
                const id = engine.engineId;
                const revision = contextVersion(id);
                const [settings, state] = await Promise.all([api.getSettings(id), api.getDynamicState(id)]);
                const profile = { options: [], values: {}, ...profiles.get(id), name: engine.title || engine.name };
                profiles.set(id, profile);
                if(filter.instanceID === engineId && contextVersion(id) === revision) setContext(id, state.context);
                const config = { ...settings };
                for(const option of profile.options) {
                    const value = profile.values[option.name] ?? option.defaultValue;
                    config[`uci:${option.name}`] = option.type === 'check' ? String(value).toLowerCase() === 'true'
                        : option.type === 'spin' ? Number(value) : String(value ?? '');
                }
                return { name: id, config, curves: state.curves };
            }));
        },
        async writeCurve({ profile, key, curve }) {
            if(curve?.values) {
                // Comparison curves share label coordinates, not each engine's allowed choices.
                const used = new Set(curve.points.map(point => point.y));
                const values = curve.values.filter((_value, index) => used.has(index));
                curve = { ...curve, values, minY: 0, maxY: values.length - 1,
                    points: curve.points.map(point => ({ ...point, y: values.indexOf(curve.values[point.y]) })) };
            }
            await saveCurve(profile, key, curve);
        }
    });
    dialog.setAttribute('aria-labelledby', 'independent-dynamic-title');
    const title = dialog.querySelector('h1');
    title.id = 'independent-dynamic-title';
    const closeButton = dialog.querySelector('.floaty-close-btn');
    closeButton.classList.remove('acas-fancy-button');
    closeButton.classList.add('settings-close', 'independent-graph-exit');
    closeButton.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>';
    closeButton.addEventListener('click', () => dialog.close());
    const exitArea = document.createElement('div');
    exitArea.className = 'independent-graph-exit-area';
    exitArea.append(closeButton);
    dialog.append(exitArea);
    dialog.setAttribute('closedby', 'closerequest');
    dialog.addEventListener('keydown', event => {
        if(navigator.platform.startsWith('Mac') && event.metaKey && event.key === '.' && !event.ctrlKey && !event.altKey) {
            event.preventDefault();
            dialog.requestClose();
        }
    });
    dialog.addEventListener('close', () => document.body.classList.remove('independent-graph-open'));
    new MutationObserver(() => {
        document.body.classList.toggle('independent-graph-open', dialog.open);
    }).observe(dialog, { attributes: true, attributeFilter: ['open'] });

    function decorate(input, key) {
        const container = input.closest('.server-settings-row, .engine-piece-filters label');
        if(!container) return;
        const title = container.querySelector('label, :scope > span');
        if(!title) return;
        if(container.tagName === 'LABEL') {
            if(!input.id) input.id = `ind-dynamic-${key}`;
            container.htmlFor = input.id;
        }
        input.dataset.key = key;
        input.dataset.dynamicValueType = input.type === 'text' ? 'text' : '';
        input.dataset.dynamicText = input.type === 'text' ? 'true' : '';
        if(input.type === 'number' || input.type === 'range') {
            input.dataset.spin = 'true';
            if(input.min !== '' && input.max !== '') input.dataset.between = `${input.min},${input.max}`;
        }
        container.classList.add('custom-input');
        title.classList.add('input-title');
        inputs.set(key, input);
    }

    async function translate() {
        await window.serverI18n.ready;
        catalog = window.serverI18n.getSharedCatalog().translations ?? {};
        document.dispatchEvent(new Event('acas-translations-updated'));
    }
    document.addEventListener('server-language-changed', () => {
        void translate().catch(error => {
            console.error('Dynamic settings translations:', error);
            toast.error(window.serverI18n.localize('Could not update graph translations.'), 5000);
        });
    });
    api.onDynamicContext(({ engineId, context }) => {
        if(engineId) {
            engineContextRevisions.set(engineId, (engineContextRevisions.get(engineId) ?? 0) + 1);
            setContext(engineId, context);
        } else {
            contextRevision++;
            for(const id of new Set([...profiles.keys(), ...engineContextRevisions.keys()])) setContext(id, {});
        }
    });
    editor.initialize();
    await translate();

    return {
        async setEngine(engineId, name, options = [], values = {}, panel = settingsPanels[0]) {
            const load = ++engineLoad;
            pendingPanel = panel;
            await editor.close();
            if(load !== engineLoad) return;
            hideLiveTooltip();
            settingsPanels.forEach(other => {
                delete other.dataset.dynamicActive;
                other.querySelectorAll('input[data-key], select[data-key], textarea[data-key]')
                    .forEach(input => { delete input.dataset.key; });
                other.querySelectorAll('.dynamic-setting-shortcut').forEach(button => { button.disabled = true; });
            });
            activePanel = panel;
            panel.dataset.dynamicActive = 'true';
            const revision = contextVersion(engineId);
            const state = await api.getDynamicState(engineId);
            if(load !== engineLoad) return;
            pendingPanel = null;
            filter.instanceID = engineId;
            filter.profileID = engineId;
            profiles.set(engineId, { name, options, values });
            inputs.clear();
            const definitions = state.definitions;
            panel.querySelectorAll('[data-setting], [data-flag], select').forEach(input => {
                if(input.closest('#engineOptionsList')) return;
                const key = input.dataset.setting || input.dataset.flag || ({
                    engineSettingsMode: 'searchMode', engineSettingsFunnel: 'funnel', engineSettingsDetail: 'hintDetail'
                })[input.id] || input.dataset.textSetting;
                if(Object.hasOwn(definitions, key)) decorate(input, key);
            });
            options.forEach(option => {
                // renderOptions groups controls by type, so use the attached option name.
                const input = [...panel.querySelectorAll('[data-option-name]')]
                    .find(element => element.dataset.optionName === option.name);
                if(option.dynamic && input) decorate(input, `uci:${option.name}`);
            });
            if(contextVersion(engineId) === revision) setContext(engineId, state.context);
            editor.refreshShortcuts();
            panel.querySelectorAll('.dynamic-setting-shortcut').forEach(button => { button.disabled = false; });
            await editor.reload();
        },
        refresh() {
            if(filter.instanceID) void editor.reload();
        },
        updateOption(engineId, name, value) {
            const profile = profiles.get(engineId);
            if(profile) profile.values[name] = value;
            if(filter.instanceID === engineId) void editor.reload();
        },
        close(panel) {
            if(panel && (pendingPanel ?? activePanel) !== panel) return Promise.resolve();
            engineLoad++;
            pendingPanel = null;
            const flushed = editor.close();
            filter.instanceID = filter.profileID = null;
            hideLiveTooltip();
            activePanel = null;
            settingsPanels.forEach(other => { delete other.dataset.dynamicActive; });
            document.querySelectorAll('.dynamic-setting-shortcut')
                .forEach(button => { button.disabled = true; });
            return flushed;
        }
    };
}
