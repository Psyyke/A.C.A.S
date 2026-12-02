import core from '../../userscript-components/DynamicSettings.js';
import { dynamicSettingDefinitions } from './independentSettings.js';

export { core as dynamicCore };
const managed = new Set(['multipv', 'uci_variant', 'uci_chess960']);

export function dynamicOptionDefinition(option) {
    if(!option || typeof option.name !== 'string' || !option.name || option.name.length > 256
        || /[\r\n\0]/.test(option.name) || option.defaultValue === undefined
        || managed.has(option.name.toLowerCase())) return null;
    if(option.type === 'check' && /^(true|false)$/i.test(String(option.defaultValue))) return { type: 'boolean' };
    if(option.type === 'spin' && String(option.defaultValue).trim() !== ''
        && Number.isSafeInteger(Number(option.defaultValue))
        && [option.min, option.max].every(value => value === undefined || Number.isSafeInteger(value))
        && Number(option.defaultValue) >= (option.min ?? -Infinity)
        && Number(option.defaultValue) <= (option.max ?? Infinity))
        return { type: 'number', min: option.min, max: option.max };
    if(option.type === 'combo' && option.vars?.includes(option.defaultValue)) return { values: option.vars };
    if(option.type === 'string' && typeof option.defaultValue === 'string' && option.defaultValue.length <= 1024
        && !/[\r\n\0]/.test(option.defaultValue)) return { type: 'text' };
    return null;
}

export function normalizeDynamicCurve(raw, definition) {
    if(!definition || !raw || typeof raw !== 'object' || Array.isArray(raw)
        || !Object.hasOwn(core.variables, raw.variable) || typeof raw.enabled !== 'boolean'
        || !['step', 'linear', 'smooth'].includes(raw.interpolation)
        || !Array.isArray(raw.points) || !raw.points.length || raw.points.length > 128
        || raw.points.some(point => !Number.isSafeInteger(point?.x) || Math.abs(point.x) > 1e9
            || !Number.isSafeInteger(point?.y) || Math.abs(point.y) > 1e12))
        throw new Error('Invalid dynamic curve.');
    const categorical = definition.values || definition.type === 'text';
    const boolean = definition.type === 'boolean';
    const values = categorical ? raw.values : undefined;
    if(categorical && (!Array.isArray(values) || !values.length || values.length > 128
        || values.some(value => value !== null && (typeof value !== 'string' || value.length > 1024
            || /[\r\n\0]/.test(value) || definition.values && !definition.values.includes(value)))))
        throw new Error('Invalid dynamic choices.');
    return core.normalizeCurve({
        variable: raw.variable, enabled: raw.enabled,
        interpolation: boolean || categorical ? 'step' : raw.interpolation,
        outsideRange: 'default', resetAtStart: false,
        boolean, decimal: false, text: definition.type === 'text',
        ...(categorical ? { values: [...values] } : {}),
        minY: categorical || boolean ? 0 : definition.min ?? null,
        maxY: categorical ? values.length - 1 : boolean ? 1 : definition.max ?? null,
        points: raw.points.map(({ x, y }) => ({ x, y }))
    });
}

export function resolveDynamicSettings(saved, curves, context, definitions = dynamicSettingDefinitions) {
    if(!curves || !Object.keys(curves).length) return saved;
    const effective = { ...saved };
    for(const [key, definition] of Object.entries(definitions)) {
        const curve = curves[key];
        if(!curve) continue;
        const value = core.resolveValue(saved[key], curve, context);
        if(definition.type === 'boolean' ? typeof value === 'boolean'
            : definition.values ? definition.values.includes(value)
                : Number.isSafeInteger(value) && value >= definition.min && value <= definition.max)
            effective[key] = value;
    }
    return effective;
}

export function optionDefault(option, values) {
    const value = values[option.name] ?? option.defaultValue;
    if(option.type === 'check') return String(value).toLowerCase() === 'true';
    if(option.type === 'spin') return Number(value);
    return String(value ?? '');
}

export function resolveDynamicOption(option, saved, curve, context) {
    const definition = dynamicOptionDefinition(option);
    if(!definition) throw new Error('This engine option does not support curves.');
    const value = core.resolveValue(saved, curve, context);
    if(definition.type === 'number') return Math.max(definition.min ?? -Number.MAX_SAFE_INTEGER,
        Math.min(definition.max ?? Number.MAX_SAFE_INTEGER, value));
    if(definition.values && !definition.values.includes(value)) return saved;
    return value;
}
