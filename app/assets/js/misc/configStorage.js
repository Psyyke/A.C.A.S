import { isLc0Engine } from '../instance/lc0Engines.js';

let pendingWrites = 0;
let writeQueue = Promise.resolve();

window.addEventListener('beforeunload', event => {
    if(!pendingWrites) return;
    event.preventDefault();
    event.returnValue = '';
});

export function updateConfig(update) {
    pendingWrites++;
    const key = USERSCRIPT_SHARED_VARS.gmConfigKey;
    let result;
    const apply = config => {
        config ??= {};
        result = update(config);
        if(result?.then) throw new TypeError('Config updates must be synchronous');
        return config;
    };
    const write = async () => {
        if(USERSCRIPT.updateValue) {
            await USERSCRIPT.updateValue(key, apply);
        } else {
            const config = apply(await USERSCRIPT.getValue(key));
            await USERSCRIPT.setValue(key, config);
        }
        return result;
    };
    const operation = USERSCRIPT.updateValue ? write() : navigator.locks
        ? navigator.locks.request('acas-config', write)
        : writeQueue.then(write);
    writeQueue = operation.catch(() => {});
    return operation.catch(error => {
        console.error('Could not save config:', error);
        toast.error(TRANS_OBJ?.screenOnly?.storageError ?? 'Could not save your settings\nCheck browser storage and try again', 8000);
        throw error;
    }).finally(() => { pendingWrites--; });
}

export function initializeSettingDefaults() {
    const defaults = {
        global: {}, profile: {},
        resolveAdvancedMode(engine, external, value) {
            if(external) return value;
            if(isLc0Engine(engine)) return true;
            return ['maia2', 'maia3'].includes(engine) ? false : value;
        }
    };
    document.querySelectorAll('input[data-key][data-default-value], textarea[data-key][data-default-value]').forEach(input => {
        const { key, defaultValue, noProfile, uciOptionType, dynamicValueType } = input.dataset;
        if(key.startsWith('DYNAMIC_')) return;
        defaults[noProfile ? 'global' : 'profile'][key] = uciOptionType === 'string' || dynamicValueType === 'text'
            ? defaultValue : VAR_TO_CORRECT_TYPE(defaultValue);
    });
    window.ACAS_SETTING_DEFAULTS = defaults;
}

