import { normalizeEngineSettings, dynamicSettingDefinitions } from './independentSettings.js';
import { dynamicOptionDefinition, normalizeDynamicCurve, optionDefault } from './independentDynamicSettings.js';
import { isDeepStrictEqual } from 'node:util';

const privateSettings = new Set(['book', 'personality', 'webhookUrl', 'webhookAvatar']);
const managed = new Set(['multipv', 'uci_variant', 'uci_chess960']);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function portableSettings(settings) {
    return Object.fromEntries(Object.entries(settings).filter(([key]) => !privateSettings.has(key)));
}

export function createEngineConfig(sha256, settings, curves, options, values) {
    return { format: 'acas-independent', version: 1, engines: {
        [sha256]: { settings: portableSettings(settings), curves,
            options: Object.fromEntries(options.filter(option => !managed.has(option.name.toLowerCase())
                && Object.hasOwn(values, option.name) && option.type !== 'button')
                .map(option => [option.name, optionDefault(option, values)])) }
    } };
}

export function readEngineConfig(config, sha256, saved, options) {
    if(!record(config) || config.format !== 'acas-independent' || config.version !== 1
        || !record(config.engines) || Object.keys(config.engines).length > 256)
        throw new Error('Invalid A.C.A.S engine config.');
    if(!Object.hasOwn(config.engines, sha256)) throw new Error('This config does not match the engine file SHA-256.');
    const entry = config.engines[sha256];
    if(!record(entry) || !record(entry.settings) || !record(entry.curves) || !record(entry.options)
        || Object.keys(entry.curves).length > 256 || Object.keys(entry.options).length > 1024)
        throw new Error('Invalid engine config contents.');
    const settings = normalizeEngineSettings({ ...entry.settings,
        ...Object.fromEntries([...privateSettings].map(key => [key, saved[key]])) });
    const normalized = portableSettings(settings);
    for(const [key, value] of Object.entries(entry.settings)) {
        if(privateSettings.has(key) || !Object.hasOwn(normalized, key)
            || !isDeepStrictEqual(normalized[key], value))
            throw new Error(`Invalid setting in config: ${key}`);
    }
    const definitions = new Map(options.map(option => [option.name, option]));
    const curves = Object.fromEntries(Object.entries(entry.curves).map(([key, curve]) => {
        const definition = key.startsWith('uci:') ? dynamicOptionDefinition(definitions.get(key.slice(4)))
            : Object.hasOwn(dynamicSettingDefinitions, key) ? dynamicSettingDefinitions[key] : null;
        if(!definition) throw new Error(`Unsupported curve in config: ${key}`);
        return [key, normalizeDynamicCurve(curve, definition)];
    }));
    const values = Object.fromEntries(Object.entries(entry.options).map(([name, value]) => {
        const option = definitions.get(name);
        const valid = option && !managed.has(name.toLowerCase()) && name.length <= 256 && !/[\r\n\0]/.test(name)
            && (option.type === 'check' ? typeof value === 'boolean'
                : option.type === 'spin' ? Number.isSafeInteger(value) && (option.min === undefined || value >= option.min)
                    && (option.max === undefined || value <= option.max)
                : ['combo', 'string'].includes(option.type) && typeof value === 'string'
                    && value.length <= 1024 && !/[\r\n\0]/.test(value)
                    && (option.type !== 'combo' || option.vars?.includes(value)));
        if(!valid) throw new Error(`Invalid engine option in config: ${name}`);
        return [name, value];
    }));
    return { settings, curves, values };
}
