import { getInputValue, setInputValue, activateInputDefaultValue } from './domInputs.js';
import { runSettingChangeObserver } from './settingChangeObserver.js';
import { settingsNavbarGlobalElem } from './elementDeclarations.js';
import { toggleSelectedNavbarItem } from './instances.js';
import { guiBroadcastChannel } from '../gui.js';
import { logActivity, formatLogValue } from '../misc/activityLog.js';
import { clearCustomBackgroundImage } from './customBackground.js';
import { pipSettingKeys } from './pip.js';
import { updateConfig } from '../misc/configStorage.js';
import { migrateFutureMoveSettings } from '../instance/futureMoves.js';
import { metricKeys } from '../instance/metricGeometry.js';

let dynamicOptionThrottleSettingUpdate = null;
let settingsUpdateVersion = 0;
export const queueConfigUpdate = updateConfig;

export function migrateRenderingSettings(config) {
    let changed = false;
    for(const scope of [config?.global, ...Object.values(config?.instance || {})]) {
        if(!scope?.profiles) continue;
        const preferred = [
            scope.chessEngineProfile && GET_PROFILE_STORAGE_KEY(scope.chessEngineProfile),
            'default',
            ...Object.keys(scope.profiles)
        ].filter((name, idx, arr) => name && arr.indexOf(name) === idx && scope.profiles[name]);

        for(const key of metricKeys) {
            const hasScopeVal = Object.hasOwn(scope, key);
            let chosen;
            let hasChosen = false;
            for(const profileKey of preferred) {
                const profileCfg = scope.profiles[profileKey];
                if(!profileCfg || !Object.hasOwn(profileCfg, key)) continue;
                if(!hasScopeVal && (!hasChosen || (profileCfg[key] === true && chosen !== true))) {
                    chosen = profileCfg[key];
                    hasChosen = true;
                }
                delete profileCfg[key];
                changed = true;
            }
            if(!hasScopeVal && hasChosen) {
                scope[key] = chosen;
                changed = true;
            }
        }
    }
    return changed;
}

export function migrateFeedbackSettings(config) {
    let changed = false;
    for(const scope of [config?.global, ...Object.values(config?.instance || {})]) {
        if(!scope) continue;
        for(const key of ['learningMode', 'feedbackInPip']) {
            if(!Object.hasOwn(scope, key)) continue;
            scope.profiles ??= {};
            scope.profiles.default ??= {};
            scope.profiles.default[key] ??= scope[key];
            delete scope[key];
            changed = true;
        }

        const profiles = scope.profiles || {};
        for(const settings of [scope, ...Object.values(profiles)]) {
            if(!settings || !Object.hasOwn(settings, 'learningPipBoard')) continue;
            if(typeof settings.learningPipBoard === 'boolean' && settings.learningMode) {
                settings.pipBoard ??= settings.learningPipBoard;
            }
            delete settings.learningPipBoard;
            changed = true;
        }
    }
    return changed;
}

export function migratePipSettings(config) {
    let changed = false;

    const globalProfiles = Object.keys(config?.global?.profiles || {});
    const keysToMigrate = ['pip', 'pipBoard', 'pipEval', 'pipSan', 'pipQuality'];
    const globalDefaults = Object.fromEntries(keysToMigrate
        .filter(key => Object.hasOwn(config?.global || {}, key))
        .map(key => [key, config.global[key]]));

    for(const scope of [config?.global, ...Object.values(config?.instance || {})]) {
        if(!scope) continue;
        const keys = keysToMigrate.filter(key => Object.hasOwn(scope, key));

        // Instance-only profiles inherited the former global panel preferences.
        // Preserve that without creating those profiles on unrelated instances.
        if(scope !== config?.global) {
            for(const [name, settings] of Object.entries(scope.profiles || {})) {
                if(globalProfiles.includes(name)) continue;
                for(const [key, value] of Object.entries(globalDefaults)) {
                    if(Object.hasOwn(settings, key) || keys.includes(key)) continue;
                    settings[key] = value;
                    changed = true;
                }
            }
        }

        if(!keys.length) continue;
        scope.profiles ??= {};
        scope.profiles.default ??= {};
        if(scope !== config?.global) {
            for(const profile of globalProfiles) scope.profiles[profile] ??= {};
        }

        for(const settings of Object.values(scope.profiles)) {
            for(const key of keys) settings[key] ??= scope[key];
        }

        for(const key of keys) delete scope[key];
        changed = true;
    }

    return changed;
}

export function migrateSuggestionMixSettings(config) {
    let changed = false;
    const legacyKeys = ['suggestionMix', 'suggestionMixWeights', 'suggestionMixPreferBook'];
    const globalDefaults = Object.fromEntries(legacyKeys
        .filter(key => Object.hasOwn(config?.global || {}, key))
        .map(key => [key, config.global[key]]));
    const globalProfiles = Object.keys(config?.global?.profiles || {});
    if(Object.keys(globalDefaults).length && !globalProfiles.includes('default')) globalProfiles.push('default');
    const convert = values => ({
        ...(Object.hasOwn(values, 'suggestionMix') ? {
            suggestionMixMode: values.suggestionMix ? 'all' : 'off',
            suggestionMixShared: true
        } : {}),
        ...Object.fromEntries(['suggestionMixWeights', 'suggestionMixPreferBook']
            .filter(key => Object.hasOwn(values, key)).map(key => [key, values[key]]))
    });
    for(const scope of [config?.global, ...Object.values(config?.instance || {})]) {
        if(!scope) continue;
        const keys = legacyKeys.filter(key => Object.hasOwn(scope, key));
        if(keys.length) {
            scope.profiles ??= {};
            scope.profiles.default ??= {};
            if(scope !== config.global) {
                for(const name of globalProfiles) scope.profiles[name] ??= {};
            }
        }
        for(const [name, settings] of Object.entries(scope.profiles || {})) {
            const inherited = scope !== config.global && !globalProfiles.includes(name) ? globalDefaults : {};
            const values = { ...inherited, ...Object.fromEntries(keys.map(key => [key, scope[key]])) };
            if(Object.hasOwn(settings, 'suggestionMix')) {
                values.suggestionMix = settings.suggestionMix;
                delete settings.suggestionMix;
                changed = true;
            }
            for(const [key, value] of Object.entries(convert(values))) {
                if(Object.hasOwn(settings, key)) continue;
                settings[key] = value;
                changed = true;
            }
        }
        for(const key of keys) {
            delete scope[key];
            changed = true;
        }
    }
    return changed;
}

function getSettingFilter(settingElem) {
    if(settingElem.dataset.globalOnly) return { ...SETTING_FILTER_OBJ, type: 'global', instanceID: null };
    return {
        ...SETTING_FILTER_OBJ,
        profileID: settingElem.closest('.dynamic-setting-profile-container')?.dataset.profileId
            ?? SETTING_FILTER_OBJ.profileID
    };
}

export function importSettings() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    
    input.onchange = e => {
        const file = e.target.files[0];
    
        if(file.type !== 'application/json') {
            const msg = TRANS_OBJ?.configInvalidFiletype ?? `Wrong file type loaded, the config needs to be a .json file!`;

            toast.error(msg, 30000);
            return;
        }

        const reader = new FileReader();

        reader.onload = async event => {
            try {
                const jsonString = event.target.result;
                const jsonData = JSON.parse(jsonString);

                if(!('instance' in jsonData)) {
                    jsonData['instance'] = {};
                }

                if(!('global' in jsonData)) {
                    const msg = TRANS_OBJ?.configInvalidError ?? 'Invalid config file, missing "global" or "instance" keys!';

                    toast.error(msg, 15000);
                    return;
                }

                migrateRenderingSettings(jsonData);
                migrateFeedbackSettings(jsonData);
                migratePipSettings(jsonData);
                migrateSuggestionMixSettings(jsonData);
                migrateFutureMoveSettings(jsonData);
                await updateConfig(config => {
                    for(const key of Object.keys(config)) delete config[key];
                    Object.assign(config, jsonData);
                });

                console.log(jsonData);

                console.log('Successfully imported settings from a config file!');

                location.reload();
            } catch(error) {
                const msg = TRANS_OBJ?.configUnknownError ?? `Error while loading config!`;

                toast.error(`${msg}\n\n${error}`, 30000);
            }
        };

        reader.readAsText(file);
    };
    
    input.click();
}

export async function exportSettings() {
    const config = await USERSCRIPT.getValue(USERSCRIPT_SHARED_VARS.gmConfigKey);

    delete config.instance;

    const configFile = new Blob([JSON.stringify(config)], {
        type: 'application/json'
    });
    
    saveAs(configFile, 'config.json');
}

export async function resetSettings() {
    const warningText = TRANS_OBJ?.settingsResetWarning ?? 'Are you sure you want to reset settings?\n\nDANGER: This action is irreversable and will reset your whole config!';

    if(confirm(warningText)) {
        await updateConfig(config => {
            for(const key of Object.keys(config)) delete config[key];
            config.global = { chessEngineProfile: 'default', profiles: { default: {} } };
        });

        try {
            if('indexedDB' in window) {
                const db = await POLYGLOT_BOOK.openDatabase();

                await new Promise((resolve, reject) => {
                    const transaction = db.transaction(POLYGLOT_BOOK.STORE_NAME, 'readwrite');
                    const store = transaction.objectStore(POLYGLOT_BOOK.STORE_NAME);
                    const request = store.clear();

                    request.onsuccess = () => resolve();
                    request.onerror = () => reject(request.error);
                    transaction.onerror = () => reject(transaction.error);
                });
            }
        } catch (error) {
            console.error('Failed to clear Polyglot opening books from storage:', error);
        }

        try {
            await clearCustomBackgroundImage();
        } catch(error) {
            console.error('Failed to clear the custom background image from storage:', error);
        }

        localStorage.removeItem('polyglotBookName');

        for(let i = localStorage.length - 1; i >= 0; i--) {
            const key = localStorage.key(i);

            if(!key.startsWith('usageStat_') && key !== 'selectedLanguage') localStorage.removeItem(key);
        }
        
        location.reload();
    }
}

export async function saveSetting(settingElem, isDirectlyCausedByUser = false, settingFilter = getSettingFilter(settingElem)) {
    ++settingsUpdateVersion;
    // Capture the owner before storage awaits, so switching tabs cannot redirect a save.
    return persistSetting({ ...settingElem.dataset }, readSetting(settingElem), { ...settingFilter }, isDirectlyCausedByUser);
}

function readSetting(settingElem) {
    const elemValue = getInputValue(settingElem);
    const preserveText = settingElem.dataset.uciOptionType === 'string' || settingElem.dataset.dynamicValueType === 'text';
    return { 'key': settingElem.dataset.key, 'value': preserveText ? String(elemValue) : VAR_TO_CORRECT_TYPE(elemValue) };
}

function writeSetting(config, dataset, settingObj, settingFilter, onlyIfMissing = false) {
    const noProfile = dataset.noProfile;
    const instance = settingFilter.instanceID;
    const profileKey = GET_PROFILE_STORAGE_KEY(settingFilter.profileID);
    const exists = name => Boolean(config.global?.profiles?.[name] || config.instance?.[instance]?.profiles?.[name]);
    if(!noProfile && !exists(profileKey)) return false;
    if(settingObj.key === 'chessEngineProfile' && !exists(GET_PROFILE_STORAGE_KEY(settingObj.value))) return false;
    const path = instance ? [settingFilter.type, instance] : [settingFilter.type];
    INIT_NESTED_OBJECT(config, path);
    let scope = path.reduce((object, key) => object[key], config);
    if(!noProfile) {
        INIT_NESTED_OBJECT(scope, ['profiles', profileKey]);
        scope = scope.profiles[profileKey];
    }
    if(onlyIfMissing && scope[settingObj.key] !== undefined) return false;
    scope[settingObj.key] = settingObj.key === 'chessEngineProfile'
        ? GET_PROFILE_STORAGE_KEY(settingObj.value) : settingObj.value;
    return true;
}

function storedScope(config, dataset, settingFilter) {
    const scope = settingFilter.instanceID
        ? config?.[settingFilter.type]?.[settingFilter.instanceID] : config?.[settingFilter.type];
    return dataset.noProfile ? scope : scope?.profiles?.[GET_PROFILE_STORAGE_KEY(settingFilter.profileID)];
}

// The userscript reads the stored config without knowing the GUI defaults, so they are stored once.
async function storeMissingDefaults(settings) {
    if(!settings.length) return;
    await updateConfig(config => {
        for(const [dataset, settingObj, settingFilter] of settings)
            writeSetting(config, dataset, settingObj, settingFilter, true);
    });
}

async function persistSetting(dataset, settingObj, settingFilter, isDirectlyCausedByUser) {
    const noProfile = dataset.noProfile;

    if(!noProfile && !settingFilter.profileID) return;

    const saved = await updateConfig(config => writeSetting(config, dataset, settingObj, settingFilter));
    if(!saved) {
        console.info('Skipped a setting save for a removed profile:', settingFilter.profileID, settingObj.key);
        return false;
    }

    if(pipSettingKeys.includes(settingObj.key)) {
        window.REFRESH_PIP_DISPLAY?.();
    }

    if(isDirectlyCausedByUser) logActivity('setting-change', `Saved ${settingObj.key}: ${formatLogValue(settingObj.value)}`, {
        instanceID: settingFilter.instanceID,
        profile: noProfile ? null : GET_HUMAN_READABLE_PROFILE_NAME(settingFilter.profileID)
    });

    const profile = await GET_PROFILE_FOR_INSTANCE(GET_HUMAN_READABLE_PROFILE_NAME(settingFilter.profileID), settingFilter.instanceID);
    if(profile?.config?.dynamicSettings) {
        // Keep the saved/default value in the setting broadcast. Dynamic values
        // are resolved when read for engine/runtime use, not written back here.
        profile.config[settingObj.key] = settingObj.value;
    }

    guiBroadcastChannel.postMessage({
        'type': 'settingSave',
        'data' : {
            'key': settingObj.key,
            'value': settingObj.value,
            instanceID: settingFilter.instanceID,
            noProfile: Boolean(noProfile),
            isDirectlyCausedByUser,
            profile,
        }
    });
    
    return true;
}

export async function removeSetting(settingElem) {
    ++settingsUpdateVersion;
    const settingFilter = { ...getSettingFilter(settingElem) };
    const elemValue  = getInputValue(settingElem);

    const settingObj = { 'key': settingElem.dataset.key, 'value': VAR_TO_CORRECT_TYPE(elemValue) };

    const noProfile = settingElem.dataset.noProfile;
    const profileKey = GET_PROFILE_STORAGE_KEY(settingFilter.profileID);

    await updateConfig(config => {
        const scope = settingFilter.instanceID ? config?.[settingFilter.type]?.[settingFilter.instanceID] : config?.[settingFilter.type];
        if(noProfile) delete scope?.[settingObj.key];
        else delete scope?.profiles?.[profileKey]?.[settingObj.key];
    });

    runSettingChangeObserver(settingElem);

    console.log(`[Setting Handler] Removed config key "${settingObj.key}" with value "${settingObj.value}"`);
}

export async function loopThroughAndUpdateSettingsValues(isDirectlyCausedByUser) {
    const version = ++settingsUpdateVersion;
    const settingFilter = { ...SETTING_FILTER_OBJ };
    const profileKey = GET_PROFILE_STORAGE_KEY(settingFilter.profileID);
    const inputElements = [...document.querySelectorAll('input[data-key], textarea[data-key]')];
    const config = await USERSCRIPT.getValue(USERSCRIPT_SHARED_VARS.gmConfigKey);
    if(version !== settingsUpdateVersion || Object.keys(settingFilter).some(key => settingFilter[key] !== SETTING_FILTER_OBJ[key])) return;

    const missingDefaults = [];
    for(const inputElem of inputElements) {
        const dynamicContainer = inputElem.closest('.dynamic-setting-profile-container');
        // Hidden profiles have their own inputs, not shared controls for the selected profile.
        if(dynamicContainer && dynamicContainer.dataset.profileId !== profileKey) continue;

        const key = inputElem.dataset.key;
        const noProfile = inputElem.dataset.noProfile;

        const instanceID = inputElem.dataset.globalOnly ? null : settingFilter.instanceID;
        const value = RESOLVE_GM_CFG_BASE_VALUE(config, key, instanceID, noProfile ? false : settingFilter.profileID);

        if(version !== settingsUpdateVersion || Object.keys(settingFilter).some(key => settingFilter[key] !== SETTING_FILTER_OBJ[key])) return;

        if(typeof value === 'boolean' || value || value === 0
            || value === '' && (inputElem.dataset.uciOptionType === 'string' || inputElem.dataset.dynamicValueType === 'text')) {
            setInputValue(inputElem, key === CONCEAL_ASSISTANCE_ACTIVE_KEY && CONCEAL_ASSISTANCE_ACTIVE !== null
                ? CONCEAL_ASSISTANCE_ACTIVE : value);
            runSettingChangeObserver(inputElem, 50, true);
        } else {
            activateInputDefaultValue(inputElem);
            runSettingChangeObserver(inputElem, 5, true);
        }

        // Engine defaults are display fallbacks, not user overrides, so they never become setoptions.
        const filter = getSettingFilter(inputElem);
        if(!key.startsWith('DYNAMIC_') && !filter.instanceID && !dynamicContainer
            && storedScope(config, inputElem.dataset, filter)?.[key] === undefined) {
            const setting = value === null || value === undefined ? readSetting(inputElem) : { key, value };
            missingDefaults.push([{ ...inputElem.dataset }, setting, { ...filter }]);
        }
    }

    document.dispatchEvent(new Event('acas-settings-updated'));
    // Stored values are never replaced, only keys the config is still missing get written.
    await storeMissingDefaults(missingDefaults);
}

export function scheduleSettingsUpdate(waitTime = 50) {
    clearTimeout(dynamicOptionThrottleSettingUpdate);
    
    dynamicOptionThrottleSettingUpdate = setTimeout(() => {
        loopThroughAndUpdateSettingsValues();
    }, waitTime);
}