// Each line is a div with two spans, so 100000 meant roughly 300k nodes per console,
// per instance, fed by an engine emitting thousands of info lines a second
const MAX_LOG_LINES = 2000;
const CONSOLE_OBJS = new Map();
const LOG_FONT_STORAGE_KEY = 'acas-server-log-font-size';
const LOG_WRAP_STORAGE_KEY = 'acas-server-log-wrap-lines';
const LOG_TIME_STORAGE_KEY = 'acas-server-log-compact-time';
const DEFAULT_LOG_FONT_SIZE = 14;
const MIN_LOG_FONT_SIZE = 10;
const MAX_LOG_FONT_SIZE = 24;
const LOG_APPEARANCE_STORAGE_KEY = 'acas-server-console-appearance';
const logFontFamilies = new Map([
    ['default', "'Cascadia Code', Consolas, monospace"],
    ['monospace', 'monospace'], ['sans-serif', 'sans-serif'], ['serif', 'serif'],
    ...['IBM Plex Sans', 'Mona Sans', 'Rubik', 'Whisper'].map(name => [name, `"${name}", monospace`])
]);
const systemLogFonts = ['Arial', 'Cascadia Code', 'Cascadia Mono', 'Consolas', 'Courier New',
    'DejaVu Sans Mono', 'Fira Code', 'Georgia', 'Hack', 'Inconsolata', 'Iosevka', 'JetBrains Mono',
    'Liberation Mono', 'Lucida Console', 'Menlo', 'Monaco', 'Noto Sans Mono', 'Roboto Mono',
    'Segoe UI', 'Source Code Pro', 'Tahoma', 'Times New Roman', 'Ubuntu Mono', 'Verdana'];
const logFontProbe = document.createElement('canvas').getContext('2d');
if(logFontProbe) {
    const sample = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    const baselines = ['monospace', 'sans-serif', 'serif'].map(family => {
        logFontProbe.font = `72px ${family}`;
        return { family, width: logFontProbe.measureText(sample).width };
    });
    systemLogFonts.forEach(name => {
        if(baselines.some(({ family, width }) => {
            logFontProbe.font = `72px "${name}", ${family}`;
            return logFontProbe.measureText(sample).width !== width;
        })) logFontFamilies.set(name, `"${name}", monospace`);
    });
} else console.warn('Could not detect installed console fonts: canvas text measurement is unavailable.');
let logFontFamily = 'default';
const logColors = { engine: '#4fc3f7', user: '#aed581', error: '#f44336', info: '#ffd54f',
    system: '#9b9b9b', savedConfig: '#977bff', defaultStartCommand: '#535353', timestamp: '#858585' };
let logFontWeight = 400;
const LOG_TIME_MODES = ['full', 'compact', 'seconds', 'none'];
const LOG_WRAP_MODES = ['wrap', 'overflow', 'aligned'];
const UCI_COLUMNS = ['depth', 'seldepth', 'multipv', 'score', 'wdl', 'time', 'nodes', 'nps',
    'hashfull', 'tbhits', 'sbhits', 'cpuload', 'currmove', 'currmovenumber'];
const parsedLogMessages = new WeakMap();
const CONSOLE_LAYOUT_STORAGE_KEY = 'acas-server-console-layout';
const consolePaneShares = { horizontal: new Map(), vertical: new Map() };
let consoleLayout = 'horizontal';
let stopConsoleResize;
const fullLogTime = new Intl.DateTimeFormat(undefined, {
    hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3, hour12: false
});
let logFontSize = DEFAULT_LOG_FONT_SIZE;
let logWrapMode = 'aligned';
let logTimeMode = 'full';

try {
    const stored = localStorage.getItem(LOG_FONT_STORAGE_KEY);
    if(stored !== null) {
        const storedSize = Number(stored);
        if(!Number.isFinite(storedSize) || storedSize < MIN_LOG_FONT_SIZE || storedSize > MAX_LOG_FONT_SIZE)
            throw new RangeError('Invalid console font size preference.');
        logFontSize = Math.round(storedSize);
    }
} catch(error) { console.warn('Could not restore console font size:', error); }

try {
    const storedWrapMode = localStorage.getItem(LOG_WRAP_STORAGE_KEY);
    if(LOG_WRAP_MODES.includes(storedWrapMode)) logWrapMode = storedWrapMode;
    else if(storedWrapMode === 'false') logWrapMode = 'overflow';
    else if(storedWrapMode === 'true') logWrapMode = 'wrap';
} catch { /* Line wrapping still works when storage is unavailable. */ }

try {
    const storedMode = localStorage.getItem(LOG_TIME_STORAGE_KEY);
    if(storedMode === 'true') logTimeMode = 'compact';
    else if(LOG_TIME_MODES.includes(storedMode)) logTimeMode = storedMode;
} catch { /* Timestamp toggling still works when storage is unavailable. */ }

document.documentElement.style.setProperty('--log-font-size', `${logFontSize}px`);
const logFontSizeInput = document.getElementById('serverLogFontSize');
const logFontWeightInput = document.getElementById('serverLogFontWeight');
const logFontFamilyInput = document.getElementById('serverLogFontFamily');
try {
    const saved = JSON.parse(localStorage.getItem(LOG_APPEARANCE_STORAGE_KEY) || 'null');
    if(saved !== null) {
        if(typeof saved !== 'object' || Array.isArray(saved) || !Number.isInteger(saved.weight)
            || saved.weight < 100 || saved.weight > 900 || saved.weight % 100 !== 0
            || !saved.colors || typeof saved.colors !== 'object' || Array.isArray(saved.colors)
            || !Object.keys(logColors).every(key => typeof saved.colors[key] === 'string'
                && /^#[0-9a-f]{6}$/i.test(saved.colors[key])))
            throw new TypeError('Invalid console appearance preference.');
        logFontWeight = saved.weight;
        Object.keys(logColors).forEach(key => { logColors[key] = saved.colors[key]; });
        if(saved.font !== undefined) {
            if(logFontFamilies.has(saved.font)) logFontFamily = saved.font;
            else console.warn('Could not restore console font: the saved family is unavailable or invalid.');
        }
    }
} catch(error) { console.warn('Could not restore console appearance:', error); }

function saveLogAppearance() {
    try { localStorage.setItem(LOG_APPEARANCE_STORAGE_KEY,
        JSON.stringify({ font: logFontFamily, weight: logFontWeight, colors: logColors })); }
    catch(error) { console.warn('Could not save console appearance:', error); }
}

function updateLogFontSizeControl() {
    if(!logFontSizeInput) return;
    logFontSizeInput.value = String(logFontSize);
    logFontSizeInput.title = `${logFontSize}px`;
    logFontSizeInput.style.setProperty('--fill', `${(logFontSize - MIN_LOG_FONT_SIZE) / (MAX_LOG_FONT_SIZE - MIN_LOG_FONT_SIZE) * 100}%`);
}
updateLogFontSizeControl();
logFontSizeInput?.addEventListener('input', () => setLogFontSize(logFontSizeInput.valueAsNumber));
document.documentElement.style.setProperty('--log-font-family', logFontFamilies.get(logFontFamily));
if(logFontFamilyInput) {
    [...logFontFamilies.keys()].filter(name => name !== 'default').sort().forEach(name => {
        logFontFamilyInput.add(new Option(name, name));
    });
    logFontFamilyInput.value = logFontFamily;
    logFontFamilyInput.addEventListener('change', async () => {
        const family = logFontFamilyInput.value;
        if(!logFontFamilies.has(family)) throw new RangeError('Invalid console font family.');
        logFontFamilyInput.disabled = true;
        try {
            await document.fonts.load(`${logFontSize}px ${logFontFamilies.get(family)}`);
            updateLogTypography(() => {
                logFontFamily = family;
                document.documentElement.style.setProperty('--log-font-family', logFontFamilies.get(family));
            });
            saveLogAppearance();
        } catch(error) {
            logFontFamilyInput.value = logFontFamily;
            console.warn('Could not load console font:', error);
        } finally {
            logFontFamilyInput.disabled = false;
        }
    });
}
document.documentElement.style.setProperty('--log-font-weight', String(logFontWeight));
if(logFontWeightInput) {
    logFontWeightInput.value = String(logFontWeight);
    logFontWeightInput.addEventListener('change', () => {
        const weight = Number(logFontWeightInput.value);
        if(!Number.isInteger(weight) || weight < 100 || weight > 900 || weight % 100 !== 0)
            throw new RangeError('Invalid console font weight.');
        updateLogTypography(() => {
            logFontWeight = weight;
            document.documentElement.style.setProperty('--log-font-weight', String(weight));
        });
        saveLogAppearance();
    });
}
Object.entries(logColors).forEach(([key, color]) => {
    document.documentElement.style.setProperty(`--log-color-${key}`, color);
    const input = document.querySelector(`[data-log-color="${key}"]`);
    if(!input) return;
    input.value = color;
    input.addEventListener('input', () => {
        if(!/^#[0-9a-f]{6}$/i.test(input.value)) throw new TypeError('Invalid console text color.');
        logColors[key] = input.value;
        document.documentElement.style.setProperty(`--log-color-${key}`, input.value);
        saveLogAppearance();
    });
});

try {
    if(localStorage.getItem(CONSOLE_LAYOUT_STORAGE_KEY) === 'vertical') consoleLayout = 'vertical';
} catch(error) { console.warn('Could not restore console layout:', error); }

function updateConsoleLayoutControl() {
    const stacked = consoleLayout === 'vertical';
    const button = document.getElementById('consoleLayoutToggle');
    if(button) {
        button.hidden = CONSOLE_OBJS.size < 2;
        const label = window.serverI18n.text(stacked ? 'sideBySideConsoles' : 'stackConsoles');
        button.title = label;
        button.setAttribute('aria-label', label);
        button.querySelector('i').className = `bi ${stacked ? 'bi-layout-split' : 'bi-view-stacked'}`;
    }
    consolesContainer.querySelectorAll('.console-splitter').forEach(divider => {
        divider.title = window.serverI18n.text('resizeConsoles');
        divider.setAttribute('aria-label', divider.title);
        divider.setAttribute('aria-orientation', stacked ? 'horizontal' : 'vertical');
    });
}

function setConsoleLayout(layout, remember = true) {
    if(!['horizontal', 'vertical'].includes(layout)) throw new Error(`Unknown console layout: ${layout}`);
    stopConsoleResize?.();
    consoleLayout = layout;
    consolesContainer.classList.toggle('stacked', layout === 'vertical');
    CONSOLE_OBJS.forEach(({ consoleSection, identifierObj }) => {
        consoleSection.style.flexGrow = consolePaneShares[layout].get(identifierObj.identifierKey) ?? 1;
    });
    updateConsoleLayoutControl();
    if(remember) try { localStorage.setItem(CONSOLE_LAYOUT_STORAGE_KEY, layout); }
    catch(error) { console.warn('Could not save console layout:', error); }
}

function refreshConsoleSplitters() {
    stopConsoleResize?.();
    consolesContainer.querySelectorAll('.console-splitter').forEach(divider => divider.remove());
    const panes = [...consolesContainer.querySelectorAll('.console-section')];
    for(let i = 1; i < panes.length; i++) {
        const before = panes[i - 1], after = panes[i];
        const divider = document.createElement('div');
        divider.className = 'console-splitter';
        divider.tabIndex = 0;
        divider.setAttribute('role', 'separator');
        divider.setAttribute('aria-valuemin', '0');
        divider.setAttribute('aria-valuemax', '100');
        const measure = () => {
            const axis = consoleLayout === 'vertical' ? 'height' : 'width';
            const sizes = panes.map(pane => pane.getBoundingClientRect()[axis]);
            panes.forEach((pane, index) => { pane.style.flexGrow = sizes[index]; });
            return { first: sizes[i - 1], total: sizes[i - 1] + sizes[i],
                min: consoleLayout === 'vertical' ? 128 : 360 };
        };
        const resize = (size, delta) => {
            const first = Math.max(size.min, Math.min(size.total - size.min, size.first + delta));
            before.style.flexGrow = first;
            after.style.flexGrow = size.total - first;
            panes.forEach(pane => consolePaneShares[consoleLayout].set(pane.dataset.consoleKey, Number(pane.style.flexGrow)));
            divider.setAttribute('aria-valuenow', String(Math.round(first / size.total * 100)));
        };
        divider.addEventListener('pointerdown', event => {
            if(event.button !== 0 || !event.isPrimary) return;
            event.preventDefault();
            stopConsoleResize?.();
            const vertical = consoleLayout === 'vertical';
            const direction = !vertical && getComputedStyle(consolesContainer).direction === 'rtl' ? -1 : 1;
            const coordinate = event => vertical ? event.clientY : event.clientX;
            const start = coordinate(event), size = measure();
            divider.setPointerCapture(event.pointerId);
            const pointerId = event.pointerId;
            const move = event => {
                if(event.pointerId === pointerId) resize(size, (coordinate(event) - start) * direction);
            };
            const stop = () => {
                divider.removeEventListener('pointermove', move);
                divider.removeEventListener('pointerup', stop);
                divider.removeEventListener('pointercancel', stop);
                divider.removeEventListener('lostpointercapture', stop);
                stopConsoleResize = undefined;
            };
            divider.addEventListener('pointermove', move);
            divider.addEventListener('pointerup', stop);
            divider.addEventListener('pointercancel', stop);
            divider.addEventListener('lostpointercapture', stop);
            stopConsoleResize = stop;
        });
        divider.addEventListener('keydown', event => {
            const vertical = consoleLayout === 'vertical';
            const negative = vertical ? 'ArrowUp' : 'ArrowLeft', positive = vertical ? 'ArrowDown' : 'ArrowRight';
            if(![negative, positive].includes(event.key)) return;
            event.preventDefault();
            const direction = !vertical && getComputedStyle(consolesContainer).direction === 'rtl' ? -1 : 1;
            resize(measure(), (event.key === positive ? 24 : -24) * direction);
        });
        after.before(divider);
        const axis = consoleLayout === 'vertical' ? 'height' : 'width';
        const first = before.getBoundingClientRect()[axis], second = after.getBoundingClientRect()[axis];
        divider.setAttribute('aria-valuenow', String(Math.round(first / (first + second) * 100)));
    }
    updateConsoleLayoutControl();
}

document.getElementById('consoleLayoutToggle')?.addEventListener('click', () =>
    setConsoleLayout(consoleLayout === 'vertical' ? 'horizontal' : 'vertical'));
setConsoleLayout(consoleLayout, false);

function updateLogTypography(update) {
    const scrollPositions = [...CONSOLE_OBJS.values()].map(({ logDiv }) => ({
        logDiv,
        atBottom: logDiv.scrollHeight - logDiv.clientHeight <= logDiv.scrollTop + 60,
        ratio: logDiv.scrollTop / Math.max(1, logDiv.scrollHeight - logDiv.clientHeight)
    }));

    update();
    scrollPositions.forEach(({ logDiv, atBottom, ratio }) => {
        logDiv.scrollTop = atBottom ? logDiv.scrollHeight : ratio * (logDiv.scrollHeight - logDiv.clientHeight);
    });
}

function setLogFontSize(size) {
    if(!Number.isInteger(size)) throw new RangeError('Invalid console font size.');
    const nextSize = Math.max(MIN_LOG_FONT_SIZE, Math.min(MAX_LOG_FONT_SIZE, size));
    if(nextSize === logFontSize) return;
    updateLogTypography(() => {
        logFontSize = nextSize;
        document.documentElement.style.setProperty('--log-font-size', `${logFontSize}px`);
        updateLogFontSizeControl();
    });
    try { localStorage.setItem(LOG_FONT_STORAGE_KEY, String(logFontSize)); }
    catch(error) { console.warn('Could not save console font size:', error); }
}

function setLogWrapMode(mode) {
    if(!LOG_WRAP_MODES.includes(mode)) throw new Error(`Unknown console line mode: ${mode}`);
    if(logWrapMode === mode) return;
    const scrollPositions = [...CONSOLE_OBJS.values()].map(({ logDiv }) => ({
        logDiv,
        atBottom: logDiv.scrollHeight - logDiv.clientHeight <= logDiv.scrollTop + 60,
        ratio: logDiv.scrollTop / Math.max(1, logDiv.scrollHeight - logDiv.clientHeight)
    }));
    logWrapMode = mode;
    CONSOLE_OBJS.forEach(({ logDiv, wrapBtn, columnWidths }) => {
        updateLogWrapControl(logDiv, wrapBtn);
        renderLogMessages(logDiv, columnWidths);
    });
    scrollPositions.forEach(({ logDiv, atBottom, ratio }) => {
        logDiv.scrollTop = atBottom ? logDiv.scrollHeight : ratio * (logDiv.scrollHeight - logDiv.clientHeight);
    });
    try { localStorage.setItem(LOG_WRAP_STORAGE_KEY, mode); } catch { /* Optional preference. */ }
}

function updateLogWrapControl(logDiv, wrapBtn) {
    logDiv.classList.toggle('no-wrap', logWrapMode !== 'wrap');
    wrapBtn.dataset.wrapMode = logWrapMode;
    wrapBtn.setAttribute('aria-pressed', 'false');
    const next = LOG_WRAP_MODES[(LOG_WRAP_MODES.indexOf(logWrapMode) + 1) % LOG_WRAP_MODES.length];
    wrapBtn.setAttribute('aria-label', window.serverI18n.text({ wrap: 'wrapOn', overflow: 'wrapOff', aligned: 'alignColumns' }[next]));
    wrapBtn.title = window.serverI18n.text({ wrap: 'wrappingOn', overflow: 'horizontalOn', aligned: 'alignedOn' }[logWrapMode]);
    wrapBtn.querySelector('i').className = `bi ${{ wrap: 'bi-arrow-return-left', overflow: 'bi-arrow-right-short', aligned: 'bi-list-columns' }[logWrapMode]}`;
}

function parseUciColumns(text) {
    const tokens = text.trim().split(/\s+/);
    if(tokens.shift() !== 'info') return null;
    const fields = new Map();
    let tail = '';
    for(let i = 0; i < tokens.length;) {
        const key = tokens[i++];
        if(['pv', 'refutation', 'currline'].includes(key)) {
            tail = [key, ...tokens.slice(i)].join(' ');
            break;
        }
        if(!UCI_COLUMNS.includes(key)) return null;
        const start = i;
        while(i < tokens.length && !UCI_COLUMNS.includes(tokens[i])
            && !['pv', 'refutation', 'currline', 'string'].includes(tokens[i])) i++;
        if(start === i) return null;
        const value = tokens.slice(start, i).join(' ');
        fields.set(key, `${key} ${value}`);
    }
    return fields.size ? { fields, tail } : null;
}

function formattedLogMessage(message, widths) {
    const parsed = parsedLogMessages.get(message);
    if(logWrapMode !== 'aligned' || !parsed) return message.dataset.rawText;
    return ('info ' + UCI_COLUMNS.filter(key => widths.has(key))
        .map(key => (parsed.fields.get(key) ?? '').padEnd(widths.get(key) + 1)).join('') + parsed.tail).trimEnd();
}

function renderLogMessages(logDiv, widths) {
    logDiv.querySelectorAll('.msg-body').forEach(message => {
        message.textContent = formattedLogMessage(message, widths);
    });
}

function formatLogTimestamp(timestamp, mode = logTimeMode) {
    const date = new Date(timestamp);
    if(mode === 'none') return '';
    if(mode === 'seconds') return String(date.getSeconds()).padStart(2, '0');
    if(mode === 'compact') {
        const seconds = String(date.getSeconds()).padStart(2, '0');
        return `${seconds}.${String(date.getMilliseconds()).padStart(3, '0')}`;
    }
    return fullLogTime.format(date);
}

function filterConsoleEntries(logDiv, filterInput) {
    const filterText = filterInput.value.toLowerCase();
    logDiv.querySelectorAll('.log-entry').forEach(entry => {
        const raw = entry.querySelector('.timestamp').textContent + entry.querySelector('.msg-body').dataset.rawText;
        entry.style.display = raw.toLowerCase().includes(filterText) ? 'flex' : 'none';
    });
}

function updateLogTimeControl(logDiv, timeBtn) {
    logDiv.dataset.timeMode = logTimeMode;
    timeBtn.dataset.timeMode = logTimeMode;
    const labels = {
        full: 'timeFull', compact: 'timeCompact', seconds: 'timeSeconds', none: 'timeNone'
    };
    const nextMode = LOG_TIME_MODES[(LOG_TIME_MODES.indexOf(logTimeMode) + 1) % LOG_TIME_MODES.length];
    const label = window.serverI18n.text('timeLabel', {
        current: window.serverI18n.text(labels[logTimeMode]),
        next: window.serverI18n.text(labels[nextMode]).toLowerCase()
    });
    timeBtn.setAttribute('aria-label', label);
    timeBtn.title = label;
}

function setLogTimeMode(mode) {
    if(!LOG_TIME_MODES.includes(mode)) throw new Error(`Unknown timestamp mode: ${mode}`);
    if(logTimeMode === mode) return;
    logTimeMode = mode;
    CONSOLE_OBJS.forEach(({ logDiv, filterInput, timeBtn }) => {
        const atBottom = logDiv.scrollHeight - logDiv.clientHeight <= logDiv.scrollTop + 60;
        const ratio = logDiv.scrollTop / Math.max(1, logDiv.scrollHeight - logDiv.clientHeight);
        updateLogTimeControl(logDiv, timeBtn);
        logDiv.querySelectorAll('.timestamp').forEach(time => {
            time.textContent = formatLogTimestamp(Number(time.dataset.timestamp));
        });
        filterConsoleEntries(logDiv, filterInput);
        logDiv.scrollTop = atBottom ? logDiv.scrollHeight : ratio * (logDiv.scrollHeight - logDiv.clientHeight);
    });
    try { localStorage.setItem(LOG_TIME_STORAGE_KEY, logTimeMode); } catch { /* Optional preference. */ }
}

function getEngineDisplayContext(identifierObj) {
    const engine = savedEngines.find(engine => engine.engineId === identifierObj.engineId);
    const name = engine?.title || engine?.name || window.serverI18n.text('unknownEngine');
    const local = identifierObj.siteDomain === 'local' && identifierObj.profileName === 'independent';
    const site = identifierObj.siteDomain || window.serverI18n.text('unknownSite');
    return { name, label: local ? name : `${name} (${site}, ${identifierObj.profileName})` };
}

async function killEngineProcess(identifierObj) {
    const { label } = getEngineDisplayContext(identifierObj);
    try {
        const result = await window.engineAPI.killEngine(identifierObj);
        if(typeof result === 'string') toast.error(`${label}: ${window.serverI18n.localize(result)}`, 5000);
        else if(result === false) toast.message(window.serverI18n.text('noLongerRunning', { label }), 2000);
    } catch(error) {
        console.error('Failed to kill engine:', error);
        toast.error(window.serverI18n.text('killError', { label }), 5000);
    }
}

// Takes one process or a list, so an engine card can stop all of its processes at once.
function createKillEngineButton(identifiers) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'kill-engine-btn acas-fancy-button';
    button.innerHTML = '<i class="bi bi-stop-fill" aria-hidden="true"></i> <span></span>';
    updateKillEngineButton(button, identifiers);
    button.onclick = async event => {
        event.stopPropagation();
        button.disabled = true;
        await Promise.all([identifiers].flat().map(killEngineProcess));
        if(button.isConnected) button.disabled = false;
    };
    return button;
}

function updateKillEngineButton(button, identifiers) {
    const label = [identifiers].flat().map(identifierObj => getEngineDisplayContext(identifierObj).label).join(', ');
    button.querySelector('span').textContent = window.serverI18n.text('kill');
    button.title = window.serverI18n.text('killHint', { label });
    button.setAttribute('aria-label', window.serverI18n.text('killLabel', { label }));
}

function log(text, type = 'info', identifierObj) {
    appendConsoleLogs([{ text, type, timestamp: Date.now() }], identifierObj);
}

function appendConsoleLogs(entries, identifierObj) {
    const consoleObj = CONSOLE_OBJS.get(identifierObj.identifierKey);

    if(!consoleObj) return console.error(`Console object not found!`, identifierObj);

    const { logDiv, filterInput, isPaused, columnWidths } = consoleObj;

    if(isPaused()) return;

    const currentFilter = filterInput.value.toLowerCase();
    const fragment = document.createDocumentFragment();
    let columnsChanged = false;
    for(const { text, type, timestamp } of entries) {
        if(!text) continue;
        const div = document.createElement('div');
        div.classList.add('log-entry', `type-${type}`);
        const time = document.createElement('span');
        time.className = 'timestamp';
        time.dataset.timestamp = String(timestamp);
        time.title = formatLogTimestamp(timestamp, 'full');
        time.textContent = logTimeMode === 'full' ? time.title : formatLogTimestamp(timestamp);
        const message = document.createElement('span');
        message.className = 'msg-body';
        message.dataset.rawText = text;
        const parsed = parseUciColumns(text);
        if(parsed) {
            parsedLogMessages.set(message, parsed);
            for(const [key, value] of parsed.fields) {
                if(value.length > (columnWidths.get(key) ?? 0)) {
                    columnWidths.set(key, value.length);
                    columnsChanged = true;
                }
            }
        }
        message.textContent = formattedLogMessage(message, columnWidths);
        div.append(time, message);
        if(currentFilter && !(time.textContent + text).toLowerCase().includes(currentFilter)) div.style.display = 'none';
        fragment.appendChild(div);
    }
    const shouldScroll = logDiv.scrollHeight - logDiv.clientHeight <= logDiv.scrollTop + 60;
    logDiv.appendChild(fragment);
    while(logDiv.childNodes.length > MAX_LOG_LINES) logDiv.removeChild(logDiv.firstChild);
    if(columnsChanged && logWrapMode === 'aligned') renderLogMessages(logDiv, columnWidths);
    if(shouldScroll) logDiv.scrollTop = logDiv.scrollHeight;
}

function addConsoleView(identifierObj) {
    const { identifierKey } = identifierObj;
    if(CONSOLE_OBJS.has(identifierKey)) return;

    let isPaused = false;
    let commandHistory = [];
    let historyIndex = -1;

    const consoleSection = document.createElement('div');
    consoleSection.className = 'console-section advanced-console';
    consoleSection.setAttribute('role', 'region');
    consoleSection.dataset.consoleKey = identifierKey;
    consoleSection.style.flexGrow = consolePaneShares[consoleLayout].get(identifierKey) ?? 1;
    consoleSection.innerHTML = `
        <div class="console-header">
            <div class="console-filter">
                <input type="text" class="logFilter" placeholder="Filter (depth, pv, ...)" />
                <span class="log-filter-placeholder" aria-hidden="true">Filter (depth, pv, ...)</span>
            </div>
            <button class="acas-fancy-button clearBtn" type="button">
                <i class="bi bi-trash3" aria-hidden="true"></i>
            </button>
            <button class="pauseBtn acas-fancy-button" type="button" aria-pressed="false">
                <i class="bi bi-pause-fill" aria-hidden="true"></i>
            </button>
            <button class="timeBtn acas-fancy-button" type="button">
                <i class="bi bi-clock" aria-hidden="true"></i>
            </button>
            <button class="wrapBtn acas-fancy-button" type="button" aria-pressed="false">
                <i class="bi bi-arrow-return-left" aria-hidden="true"></i>
            </button>
            <button class="consoleSettingsBtn acas-fancy-button" type="button"
                aria-haspopup="dialog" aria-controls="engineSettingsDialog">
                <i class="bi bi-sliders" aria-hidden="true"></i>
            </button>
        </div>
        <div class="log" title="Ctrl + scroll to resize log text"></div>
        <div class="input-area">
            <input class="cmdInput" autofocus />
        </div>`;

    consoleSection.querySelector('.console-header').appendChild(createKillEngineButton(identifierObj));

    const logDiv = consoleSection.querySelector('.log');
    const cmdInput = consoleSection.querySelector('.cmdInput');
    const filterInput = consoleSection.querySelector('.logFilter');
    const pauseBtn = consoleSection.querySelector('.pauseBtn');
    const clearBtn = consoleSection.querySelector('.clearBtn');
    consoleSection.querySelector('.consoleSettingsBtn').onclick = () =>
        document.dispatchEvent(new CustomEvent('engine-settings-open', { detail: identifierObj.engineId }));
    const timeBtn = consoleSection.querySelector('.timeBtn');
    timeBtn.onclick = () => setLogTimeMode(LOG_TIME_MODES[(LOG_TIME_MODES.indexOf(logTimeMode) + 1) % LOG_TIME_MODES.length]);
    updateLogTimeControl(logDiv, timeBtn);
    const wrapBtn = consoleSection.querySelector('.wrapBtn');
    wrapBtn.onclick = () => setLogWrapMode(LOG_WRAP_MODES[(LOG_WRAP_MODES.indexOf(logWrapMode) + 1) % LOG_WRAP_MODES.length]);
    updateLogWrapControl(logDiv, wrapBtn);
    logDiv.addEventListener('wheel', event => {
        if(!event.ctrlKey) return;
        event.preventDefault();
        event.stopPropagation();
        if(event.deltaY !== 0) setLogFontSize(logFontSize + (event.deltaY < 0 ? 1 : -1));
    }, { passive: false });

    pauseBtn.onclick = () => {
        isPaused = !isPaused;
        updatePauseControl(pauseBtn, isPaused);
    };

    const columnWidths = new Map();
    clearBtn.onclick = () => { logDiv.replaceChildren(); columnWidths.clear(); };

    filterInput.addEventListener('input', () => {
        filterConsoleEntries(logDiv, filterInput);
    });

    cmdInput.addEventListener('wheel', event => {
        if(event.ctrlKey || event.metaKey || consolesContainer.scrollWidth <= consolesContainer.clientWidth) return;
        const direction = getComputedStyle(consolesContainer).direction === 'rtl' ? -1 : 1;
        const delta = event.deltaX || event.deltaY * direction;
        if(!delta) return;
        event.preventDefault();
        const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE
            ? parseFloat(getComputedStyle(cmdInput).fontSize)
            : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? consolesContainer.clientWidth : 1;
        consolesContainer.scrollLeft += delta * unit;
    }, { passive: false });

    cmdInput.addEventListener('keydown', async function(e) {
        if(e.key === 'Enter') {
            const cmd = this.value.trim();
            if(!cmd) return;

            const successfullySent = await window.engineAPI.sendManualUciToEngine(cmd, identifierObj);

            if(successfullySent) {
                log(cmd, 'user', identifierObj);
                commandHistory.unshift(cmd);
                if(commandHistory.length > 50) commandHistory.pop();
            } else {
                log(window.serverI18n.text('commandError'), 'error', identifierObj);
            }

            this.value = '';
            historyIndex = -1;
        }
        else if(e.key === 'ArrowUp') {
            if(historyIndex < commandHistory.length - 1) {
                historyIndex++;
                this.value = commandHistory[historyIndex];
            }
        } else if(e.key === 'ArrowDown') {
            if(historyIndex > 0) {
                historyIndex--;
                this.value = commandHistory[historyIndex];
            } else {
                historyIndex = -1;
                this.value = '';
            }
        }
    });

    consolesContainer.prepend(consoleSection);

    CONSOLE_OBJS.set(identifierObj.identifierKey, {
        consoleSection,
        logDiv,
        cmdInput,
        filterInput,
        pauseBtn,
        clearBtn,
        timeBtn,
        wrapBtn,
        columnWidths,
        identifierObj,
        'isPaused': () => isPaused
    });
    updateConsoleLanguage(CONSOLE_OBJS.get(identifierKey));
    refreshConsoleSplitters();
}

function updateConsoleLanguage(consoleObj) {
    const { consoleSection, logDiv, cmdInput, filterInput, pauseBtn, clearBtn, timeBtn, wrapBtn, identifierObj, isPaused } = consoleObj;
    const t = window.serverI18n.text;
    filterInput.placeholder = t('filter');
    consoleSection.querySelector('.log-filter-placeholder').textContent = filterInput.placeholder;
    clearBtn.title = t('clear');
    clearBtn.setAttribute('aria-label', t('clear'));
    const settingsBtn = consoleSection.querySelector('.consoleSettingsBtn');
    updatePauseControl(pauseBtn, isPaused());
    logDiv.title = t('resizeLogs');
    updateLogTimeControl(logDiv, timeBtn);
    updateLogWrapControl(logDiv, wrapBtn);
    const { name, label } = getEngineDisplayContext(identifierObj);
    settingsBtn.title = t('engineSettings');
    settingsBtn.setAttribute('aria-label', t('engineSettingsLabel', { name }));
    cmdInput.placeholder = `UCI "${name}"`;
    cmdInput.setAttribute('aria-label', cmdInput.placeholder);
    consoleSection.setAttribute('aria-label', label);
    updateKillEngineButton(consoleSection.querySelector('.kill-engine-btn'), identifierObj);
}

function updatePauseControl(pauseBtn, isPaused) {
    const label = window.serverI18n.text(isPaused ? 'resume' : 'pause');
    pauseBtn.title = label;
    pauseBtn.setAttribute('aria-label', label);
    pauseBtn.setAttribute('aria-pressed', String(isPaused));
    pauseBtn.classList.toggle('active', isPaused);
    pauseBtn.querySelector('i').className = `bi ${isPaused ? 'bi-play-fill' : 'bi-pause-fill'}`;
}

document.addEventListener('server-language-changed', () => {
    CONSOLE_OBJS.forEach(updateConsoleLanguage);
    updateConsoleLayoutControl();
});
document.addEventListener('engine-grid-rendered', () => CONSOLE_OBJS.forEach(updateConsoleLanguage));

async function removeConsoleView(identifierObj) {
    const consoleObj = CONSOLE_OBJS.get(identifierObj.identifierKey);

    if(consoleObj) {
        consoleObj.consoleSection.remove();
        CONSOLE_OBJS.delete(identifierObj.identifierKey);
        Object.values(consolePaneShares).forEach(shares => shares.delete(identifierObj.identifierKey));
        refreshConsoleSplitters();
    }
}