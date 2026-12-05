import { createDynamicSettingsEditor } from './dynamicSettingsEditor.js';
import { logActivity } from '../misc/activityLog.js';
import { updateConfig } from '../misc/configStorage.js';
import { dynamicSettingsGraphElem as graph, dynamicSettingsElements as ui, dynamicSettingsDialogElem as dialog,
    dynamicSettingsBodyElem, dynamicGraphPanelElem, dynamicEvaluationTabElem, settingsNavbarElem } from './elementDeclarations.js';

const storageKey = DYNAMIC_SETTINGS_STORAGE_KEY;
let editor;
const getEditor = () => editor ??= createDynamicSettingsEditor({
    core: AppDynamicSettingsCore, graph, ui, dialog, dynamicSettingsBodyElem,
    dynamicGraphPanelElem, dynamicEvaluationTabElem, settingsNavbarElem,
    shortcutRoot: ':is(#main-setting-panel, #concealment-settings)',
    filter: SETTING_FILTER_OBJ,
    profileName: name => GET_HUMAN_READABLE_PROFILE_NAME(name),
    coerceValue: value => VAR_TO_CORRECT_TYPE(value),
    parseBounds: value => PARSE_MINMAX_FROM_STR(value),
    translations: () => ({ configTranslations: FULL_TRANS_OBJ?.configTranslations,
        winning: TRANS_OBJ?.winning, losing: TRANS_OBJ?.losing }),
    externalEngineName: id => GET_HUMAN_READABLE_EXTERNAL_ENGINE_NAME(id),
    channel: new BroadcastChannel(GUI_BROADCAST_NAME),
    toast, logActivity,
    async readProfiles(instanceID) {
        const config = await USERSCRIPT.getValue(USERSCRIPT_SHARED_VARS.gmConfigKey);
        const globalProfiles = config?.global?.profiles ?? {};
        const instanceProfiles = instanceID ? config?.instance?.[instanceID]?.profiles ?? {} : {};
        return [...new Set([...Object.keys(globalProfiles), ...Object.keys(instanceProfiles)])].map(key => ({
            name: GET_HUMAN_READABLE_PROFILE_NAME(key),
            config: { concealAssistanceActive: config?.global?.concealAssistanceActive ?? false,
                ...globalProfiles[key], ...instanceProfiles[key] },
            curves: { ...globalProfiles[key]?.[storageKey], ...instanceProfiles[key]?.[storageKey] }
        }));
    },
    async writeCurve({ instanceID, profile, key, curve, previousCurve }) {
        const profileKey = GET_PROFILE_STORAGE_KEY(profile);
        await updateConfig(config => {
            if(!config.global?.profiles?.[profileKey] && !config.instance?.[instanceID]?.profiles?.[profileKey])
                throw new Error('The profile for this dynamic setting no longer exists');
            const path = instanceID ? ['instance', instanceID, 'profiles', profileKey] : ['global', 'profiles', profileKey];
            INIT_NESTED_OBJECT(config, [...path, storageKey]);
            const target = path.reduce((object, part) => object[part], config)[storageKey];
            if(curve) target[key] = curve;
            else if(instanceID && config.global?.profiles?.[profileKey]?.[storageKey]?.[key])
                target[key] = { ...previousCurve, enabled: false, points: [] };
            else delete target[key];
        });
    }
});

export const initializeDynamicSettings = () => getEditor().initialize();
export const setDynamicSettingsContext = (...args) => getEditor().setDynamicSettingsContext(...args);
export const removeDynamicSettingsContext = (...args) => getEditor().removeDynamicSettingsContext(...args);
