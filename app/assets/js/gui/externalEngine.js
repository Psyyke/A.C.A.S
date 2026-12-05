import { chessEngineDropdown, externalChessEngineDropdown, externalChessEngineInput, externalEngineDropdownListElem,
    installAcasServerTextElem } from './elementDeclarations.js';
import { setInputValue, initializeSettingInputElem } from './domInputs.js';
import { saveSetting } from './settings.js';

let engineListVersion = 0;

export function updateExternalEngineDropdownState() {
    const hasEngines = !!externalChessEngineDropdown.querySelector('.dropdown-list-container .dropdown-item');
    const isEnabled = !!IS_EXTERNAL_ENGINE_SETTING_ACTIVE[SETTING_FILTER_OBJ.profileID];

    chessEngineDropdown.classList.toggle('blurred', isEnabled);

    // Keep the empty-state installation instructions readable and clickable.
    externalChessEngineDropdown.classList.toggle('blurred', hasEngines && !isEnabled);
}

export async function updateEnginesList(engines) {
    const version = ++engineListVersion;
    const owner = { ...SETTING_FILTER_OBJ };
    const installText = installAcasServerTextElem;
    const dropdownListContainer = externalEngineDropdownListElem;
    const input = externalChessEngineInput;

    const config = await USERSCRIPT.getValue(USERSCRIPT_SHARED_VARS.gmConfigKey);
    if(version !== engineListVersion) return;
    if(Object.keys(owner).some(key => owner[key] !== SETTING_FILTER_OBJ[key])) return updateEnginesList(engines);
    const selectedEngineID = RESOLVE_GM_CFG_VALUE(config, 'externalChessEngine', owner.instanceID, owner.profileID);

    function toggleDropdown() {
        if(engines?.length !== 0) {
            dropdownListContainer.classList.remove('hidden');
            installText.classList.add('hidden');
        } else {
            dropdownListContainer.classList.add('hidden');
            installText.classList.remove('hidden');
        }
    }

    toggleDropdown();

    const currentIds = new Set(engines.map(e => String(e.engineId)));
    const selectedItemClass = 'selected-list-item';

    const existingElements = dropdownListContainer.querySelectorAll('.dropdown-item');
    existingElements.forEach(el => {
        const id = el.dataset.value;

        if(currentIds.has(id)) return;

        const paramInputElem = document.querySelector(`input[data-key="${GET_EXTERNAL_PARAM_DB_KEY(id)}"]`);

        if(paramInputElem) paramInputElem.closest('.direct-engine-settings-container')?.remove();

        el.remove();
    });

    let foundSelectedEngineID = false;
    
    const createParamsInput = (titleText, engineId) => {
        const dbKey = GET_EXTERNAL_PARAM_DB_KEY(engineId);
        const existingDbValue = RESOLVE_GM_CFG_VALUE(config, dbKey, owner.instanceID, owner.profileID);

        const container = document.createElement('div');
        const input = document.createElement('input');

        container.classList.add('textfield-input');
        container.classList.add('custom-input');
        container.classList.add('dynamic-param-input');
        if(existingDbValue) setInputValue(input, existingDbValue);

        input.dataset.key = dbKey;
        input.dataset.defaultValue = '';
        input.placeholder = `--name=value (${titleText})`;
        input.setAttribute('aria-label', titleText);
        input.type = 'text';
        input.classList.add('direct-ees-input');
        
        container.appendChild(input);

        return container;
    }

    for(const engine of engines) {
        const engineId = String(engine.engineId);
        const alreadyExistingItem = dropdownListContainer.querySelector(`[data-value="${engineId}"]`);

        if(alreadyExistingItem) {
            const headerDiv = alreadyExistingItem.firstElementChild;
            const typeTag = headerDiv?.querySelector('.engine-type-tag');
            const small = alreadyExistingItem.querySelector('small');

            if(headerDiv && typeTag) {
                const titleText = `${engine?.title || ''} `;
                if(headerDiv.firstChild) headerDiv.firstChild.textContent = titleText;
                else headerDiv.prepend(document.createTextNode(titleText));
                typeTag.textContent = engine?.name || '';
            }
            if(small) small.textContent = GET_NICE_PATH(engine?.path);

            if(engineId === String(selectedEngineID)) {
                foundSelectedEngineID = true;
            }

            continue;
        }

        const item = document.createElement('div');
        item.className = 'dropdown-item large';
        item.dataset.value = engineId;

        if(engineId === String(selectedEngineID)) {
            item.classList.add(selectedItemClass);
            foundSelectedEngineID = true;
        }
        
        const headerDiv = document.createElement('div');
        headerDiv.textContent = `${engine?.title || ''} `;
        
        const typeTag = document.createElement('span');
        typeTag.className = 'engine-type-tag list-tag';
        typeTag.textContent = engine?.name || '';
        
        headerDiv.appendChild(typeTag);

        const small = document.createElement('small');
        small.textContent = GET_NICE_PATH(engine?.path);

        item.appendChild(headerDiv);
        item.appendChild(small);

        dropdownListContainer.appendChild(item);

        const engineSettingsContainer = document.createElement('div');
        engineSettingsContainer.className = 'direct-engine-settings-container';
        
        const paramsInputContainer = createParamsInput('Launch parameters', engineId);
        const paramsInput = paramsInputContainer.querySelector('input');

        engineSettingsContainer.appendChild(paramsInputContainer);
        dropdownListContainer.appendChild(engineSettingsContainer);

        initializeSettingInputElem(paramsInput, true);
    }

    updateExternalEngineDropdownState();

    if(!foundSelectedEngineID) {
        // If a previously selected engine was stored but is no longer available, warn the user.
        if(selectedEngineID) {
            const notAvailableText = TRANS_OBJ?.noExternalEngineAnymore ?? 'The previously selected EXTERNAL engine is not available anymore. Select a new one.';

            toast.warning(`${notAvailableText}\n\n(ID: ${selectedEngineID})`, 5000);
        }

        // Persist the fallback immediately, not via two delayed click handlers.
        const firstEngine = dropdownListContainer.querySelector('.dropdown-item');
        setInputValue(input, firstEngine?.dataset.value || '');
        if(firstEngine) {
            input.dispatchEvent(new Event('input'));
            await saveSetting(input, false, owner);
        }
    } else {
        // Restoring the selection is not a setting change and must not reload engines.
        setInputValue(input, String(selectedEngineID));
        input.dispatchEvent(new Event('input'));
    }
}

export function setIsExternalEngineSettingActive(value) {
    IS_EXTERNAL_ENGINE_SETTING_ACTIVE[SETTING_FILTER_OBJ.profileID] = value;

    updateExternalEngineDropdownState();

    localStorage.setItem(EE_ACTIVE_STORAGE_KEY, JSON.stringify(IS_EXTERNAL_ENGINE_SETTING_ACTIVE));
}

export function removeOldExternalEngineSettings(config) {
    const profileNamesAtLaunchTime = Object.keys(config?.global?.profiles ?? {});

    Object.keys(IS_EXTERNAL_ENGINE_SETTING_ACTIVE).forEach(profileName => {
        if(!profileNamesAtLaunchTime.includes(profileName))
            delete IS_EXTERNAL_ENGINE_SETTING_ACTIVE[profileName];
    });

    for(const profileName of profileNamesAtLaunchTime) {
        IS_EXTERNAL_ENGINE_SETTING_ACTIVE[profileName] = Boolean(
            config.global.profiles[profileName]?.useExternalChessEngine ?? config.global.useExternalChessEngine);
    }
}