export function findUciOption(options, name) {
    return options?.get(name) ?? (options && [...options.values()].find(option => option.name.toLowerCase() === name.toLowerCase()));
}

export function parseSetOption(command, engineOptions) {
    if(typeof command !== 'string' || /[\r\n]/.test(command)) return null;
    const match = /^setoption\s+name\s+(.+?)(?:\s+(value)(?:\s+(.*))?)?$/i.exec(command.trim());
    if(!match) return null;
    const text = match[1].replace(/\s+/g, ' ');
    if(/^value(?: |$)/i.test(text)) return null;
    const option = findUciOption(engineOptions, text), name = option?.name ?? text;
    if(!match[2]) return { name, value: null };
    let value = match[3] ?? '';
    // Older clients doubled the separator. An advertised string or combo may literally start with "value".
    if(!['string', 'combo'].includes(option?.type)) {
        value = value.replace(/^value(?:\s+|$)/, '');
        if(value.toLowerCase() === 'value') return null;
    }

    if(value === '<empty>') value = '';
    const shouldParseTypedValue = value !== ''
        && (!engineOptions || option?.type === 'check' || option?.type === 'spin');

    // Preserve string options verbatim, including numeric-looking paths and names.
    // Before the handshake there is no type information, so keep the wire text.
    if(shouldParseTypedValue) {
        if(value === 'true') value = true;
        else if(value === 'false') value = false;
        else if(Number.isFinite(Number(value))) value = Number(value);
    }

    return { name, value };
}

export function formatSetOption(name, value) {
    if(value == null) return `setoption name ${name}`;
    if(value === '<empty>') value = '';

    return `setoption name ${name} value ${value}`;
}

export function parseUciOption(line) {
    const header = /^option\s+name\s+(.+?)\s+type\s+(button|spin|string|check|combo)(?:\s+(.*))?$/i.exec(line.trim());
    if(!header) return null;
    const type = header[2].toLowerCase(), name = header[1].replace(/\s+/g, ' ');
    if(type === 'string') {
        const value = /^default(?:\s+(.*))?$/i.exec(header[3] || '');
        return value ? { name, type, hasDefault: true, defaultValue: value[1] === '<empty>' ? '' : value[1] || '' }
            : { name, type, hasDefault: false };
    }
    const tokens = (header[3] || '').split(/\s+/);
    const defaultIndex = tokens.indexOf('default');
    const option = { name, type, hasDefault: defaultIndex !== -1 };

    const isKeyword = token => ['default', 'min', 'max', 'var'].includes(token);
    if(option.type === 'spin') {
        for(const key of ['min', 'max']) {
            const index = tokens.indexOf(key);
            if(index !== -1 && Number.isFinite(Number(tokens[index + 1]))) option[key] = Number(tokens[index + 1]);
        }
    }
    if(option.type === 'combo') {
        const vars = tokens.flatMap((token, index) => {
            if(token !== 'var') return [];
            const end = tokens.findIndex((next, nextIndex) => nextIndex > index && isKeyword(next));
            return [tokens.slice(index + 1, end === -1 ? undefined : end).join(' ')];
        });
        if(vars.length) option.vars = vars;
    }

    if(!option.name || !option.hasDefault) return option;

    const defaultEndIndex = tokens.findIndex((token, index) =>
        index > defaultIndex && ['min', 'max', 'var'].includes(token));

    option.defaultValue = tokens.slice(defaultIndex + 1,
        defaultEndIndex === -1 ? undefined : defaultEndIndex).join(' ');
    if(option.defaultValue === '<empty>') option.defaultValue = '';

    return option;
}

export function isDefaultUciOptionValue(value, option) {
    if(!option?.hasDefault) return false;
    if(option.type === 'check') return String(value).toLowerCase() === String(option.defaultValue).toLowerCase();
    if(option.type === 'spin') return Number(value) === Number(option.defaultValue);

    // Older clients saved Lc0 numeric overrides as numbers. Two actual strings may be different filenames.
    if(option.type === 'string' && typeof value === 'number' && option.defaultValue.trim() !== ''
        && Number.isFinite(Number(option.defaultValue)))
        return Number(value) === Number(option.defaultValue);

    return String(value === '<empty>' ? '' : value) === option.defaultValue;
}

export function isValidSavedUciOptionValue(value, option) {
    if(!option || option.type === 'button' || value == null || /[\r\n\0]/.test(String(value))) return false;

    const isTextValue = typeof value === 'string';
    const isNumericValue = typeof value === 'number' && Number.isFinite(value);
    const isIntegerValue = typeof value !== 'boolean' && String(value).trim() !== ''
        && Number.isInteger(Number(value));

    // Old versions turned empty string values into booleans. Never replay those
    // as file paths, backend arguments or numeric strings such as Lc0 Contempt.
    if(option.type === 'combo' && option.vars) return option.vars.includes(String(value));
    if(option.type === 'string' || option.type === 'combo')
        return isTextValue || isNumericValue;
    if(option.type === 'check') return /^(true|false)$/i.test(String(value));
    if(option.type === 'spin') return isIntegerValue && (option.min === undefined || Number(value) >= option.min)
        && (option.max === undefined || Number(value) <= option.max);

    return false;
}

export function getSavedUciOptionsToReplay(savedOptions, engineOptions) {
    const entries = new Map();
    for(const [name, value] of Object.entries(savedOptions ?? {})) {
        const option = findUciOption(engineOptions, name);
        if(isValidSavedUciOptionValue(value, option) && !isDefaultUciOptionValue(value, option))
            entries.set(option.name, value);
    }
    return [...entries];
}
