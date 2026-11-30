import { Chessground } from '../../assets/libraries/chessgroundx/chessground.js';
import { Chess } from '../../app/assets/engines/libraries/chessjs/chess.js';
import { PersonalityEngine } from '../../app/assets/js/personality/engine.js';
import { createPersonality, decodePersonality, encodePersonality, rankPersonality, maxPersonalityBytes, maxPersonalityTolerance } from '../../app/assets/js/personality/personality.js';
import { personalityPresets, personalityRules, ruleIds } from '../../app/assets/js/personality/rules.js';
import { mistakeCategories, mistakeSelectionWeights } from '../../app/assets/js/personality/mistakes.js';
import { startFen } from './book.js';
import { settingHelp, fieldHelp } from './help.js?v=wide-rates';
import { bookArrow, fitBookArrows } from './bookArrow.js';
import { moveArrowConfig } from '../../app/assets/js/misc/arrowStyle.js';
import { initializeAutofit } from './personalityAutofit.js?v=personality-no-wrapped';

const $ = id => document.getElementById(id);
const number = value => value.toLocaleString('en-US');
const studioPresets = { default: { name:'Default', weights:{} }, ...personalityPresets };
const defaultEnginePriority = 25;
const positiveTone = '#288b5a';
const createStudioPersonality = (name, weights) => ({ ...createPersonality(name, weights), engineWeight:defaultEnginePriority, depth:5 });
const eventFeatures = new Set(['checks', 'exchanges', 'castling', 'retreats', 'flankPawns', 'earlyQueen',
    'forks', 'recapture', 'development', 'samePiece', 'repetition', 'pawn', 'knight', 'bishop', 'rook', 'queen']);
const weightedFeatures = new Set(['captures', 'sacrifice', 'rescue', 'freeCaptures', 'nearReply']);
const featureTypes = [
    { id:'events', headers:[
        ['feature', 'Events', 'Moves that either have an event or do not, such as giving check.'],
        ['change', 'New %', 'The percentage of personality moves with this event. The arrow shows whether it is higher or lower than Base.'],
        ['neutral', 'Base %', 'The percentage of Base moves with this event. Base is the same engine without the personality. Small samples and different positions can make comparisons misleading.']
    ] },
    { id:'weighted', headers:[
        ['feature', 'Weighted signals', 'Signals that vary in size, such as material risk where exposure of a more valuable piece counts more.'],
        ['change', 'Change', 'How much the average personality signal differs from Base. For example, +25% means a larger signal, not necessarily 25% more moves. If Base is zero, the personality value is shown in points per 100 moves instead.'],
        ['neutral', 'Base pts', "The base engine's average signal in normalized feature points per 100 moves. Base is the same engine without the personality. These are not chess points or percentages."]
    ] },
    { id:'position', headers:[
        ['feature', 'Position changes', 'Signed changes in a position feature, such as gaining or losing center control.'],
        ['change', 'Change', 'The difference from Base as a percentage of its magnitude. For example, changing from -2 to +1 is +150%. If Base is zero, the personality value is shown in points per 100 moves instead.'],
        ['neutral', 'Base pts', "The base engine's average position change in normalized feature points per 100 moves. Base is the same engine without the personality. Values can be negative. Different positions and small samples can affect the comparison."]
    ] }
];
const featureType = rule => eventFeatures.has(rule.id) ? 0 : weightedFeatures.has(rule.id) ? 1 : 2;
const eventRate = value => value > 0 && value < 0.001 ? '<0.1%' : `${(value * 100).toFixed(1)}%`;
function featurePoints(value, signed = false) {
    if(value === 0) return '0';
    const magnitude = Math.abs(value * 100);
    const prefix = value < 0 ? '-' : signed ? '+' : '';
    return magnitude < 0.01 ? (value < 0 ? '>-0.01' : signed ? '<+0.01' : '<0.01')
        : prefix + magnitude.toFixed(2).replace(/\.?0+$/, '');
}
function featureChange(personality, base) {
    const change = (personality - base) / Math.abs(base) * 100;
    if(change > 1000000) return '>1M%';
    if(change < -1000000) return '<-1M%';
    if(change === 0) return '0%';
    if(Math.abs(change) < 0.5) return '≈0%';
    const magnitude = Math.abs(change).toLocaleString('en-US', { maximumFractionDigits:0, notation:'compact' });
    const approximate = magnitude === '100' && Math.abs(change) !== 100 ? '≈' : '';
    return `${approximate}${change > 0 ? '+' : '-'}${magnitude}%`;
}

export function initializePersonalityStudio({ getProfile, onChange }) {
    let profile = structuredClone(getProfile() || createStudioPersonality());
    const rules = $('personality-rule-controls');
    const wideRules = matchMedia('(min-width: 960px) and (min-height: 400px)');
    const wingObserver = new ResizeObserver(entries => {
        for(const entry of entries) {
            const wing = entry.target.closest('.personality-rule-wing');
            if(wing) updateWingFade(wing);
        }
    });
    function updateWingFade(wing) {
        wing.parentElement.classList.toggle('has-more', wing.scrollTop + wing.clientHeight < wing.scrollHeight - 1);
        if(wideRules.matches && wing.classList.contains('personality-rule-wing-basic')) {
            const bounds = wing.getBoundingClientRect();
            const pinned = [...wing.querySelectorAll('.personality-rule-group h3')].find(heading => {
                const rect = heading.getBoundingClientRect();
                const bottom = parseFloat(getComputedStyle(heading).bottom);
                return rect.top > bounds.top + 1 && Math.abs(bounds.bottom - rect.bottom - bottom) < 1;
            });
            wing.parentElement.style.setProperty('--fade-offset', `${pinned ? bounds.bottom - pinned.getBoundingClientRect().top : 0}px`);
        }
    }
    function placeRuleControls() {
        const focused = rules.contains(document.activeElement) ? document.activeElement : null;
        const target = wideRules.matches ? $('personality-workspace') : document.querySelector('.personality-editor');
        target.append(rules);
        for(const wing of rules.querySelectorAll('.personality-rule-wing')) wing.tabIndex = wideRules.matches ? 0 : -1;
        for(const button of rules.querySelectorAll('.personality-rule-jump')) button.disabled = !wideRules.matches;
        focused?.focus({ preventScroll:true });
    }
    wideRules.addEventListener('change', placeRuleControls);
    placeRuleControls();
    let engine = null, controller = null, worker = null, batch = null, busy = false, completionAudio = null;
    let candidates = [], analysisFen = null, analysisDepth = null, analysisEngineKey = null, autofit = null, baselineProfile = null, baselineStats = null;
    const sliderReferences = new Map();
    let future = [], analysisTimer = null, activeJob = null;
    let restoreWarning = '';
    const settingsKey = 'booksmith-personality-ui';
    const settingsIds = ['personality-batch-games', 'personality-batch-lanes'];
    const oldLearningSettings = ['personality-feature-set', 'personality-training-moves', 'personality-period', 'personality-from', 'personality-to'];
    let ui = {};
    try { ui = JSON.parse(localStorage.getItem(settingsKey) || '{}'); }
    catch(failure) { console.error('Personality settings could not be read:', failure); error('Saved settings could not be read.'); }
    if(!ui || typeof ui !== 'object' || Array.isArray(ui)) {
        console.error('Invalid saved personality settings:', ui);
        error('Saved settings were invalid. Using the default controls.');
        ui = {};
    }
    function saveSettings() {
        const settings = Object.fromEntries(settingsIds.map(id => [id, $(id).value]));
        if(typeof ui['personality-batch-depth'] === 'string') settings['personality-batch-depth'] = ui['personality-batch-depth'];
        for(const id of oldLearningSettings) if(typeof ui[id] === 'string') settings[id] = ui[id];
        Object.assign(settings, { fen:chess.fen(), orientation:board.state.orientation, periodChosen:ui.periodChosen === true,
            line:{ start:chess.header().FEN || startFen, moves:chess.history(), future:future.map(move => move.san) } });
        try { localStorage.setItem(settingsKey, JSON.stringify(settings)); ui = settings; }
        catch(failure) { console.error('Personality settings could not be saved:', failure); error('Settings could not be saved in this browser.'); }
    }
    function currentDepth() {
        const saved = Number(ui['personality-batch-depth']);
        return profile.depth ?? (Number.isInteger(saved) && saved >= 1 && saved <= 18 ? saved : 5);
    }
    const chess = new Chess();
    const learned = $('personality-learned');
    const learnedHelp = settingHelp(learned, learned, '', undefined, { aboveElement:learned, maxWidth:350 });
    const board = Chessground($('personality-board').querySelector('.cg-wrap'), {
        coordinates: true, animation: { enabled: true, duration: 120 }, premovable: { enabled: false },
        drawable: { enabled: true, visible: true }, movable: { free: false, showDests: true, events: { after: play } }
    });
    if(ui && typeof ui === 'object') {
        for(const id of settingsIds) {
            if(typeof ui[id] !== 'string') continue;
            const input = $(id), previous = input.value;
            input.value = ui[id];
            if(input.tagName === 'SELECT' && !input.value || !input.checkValidity()) {
                console.error('Invalid saved personality control:', id, ui[id]);
                error('Some saved controls were invalid. Using their defaults.');
                input.value = previous;
            }
        }
        let savedPositionValid = false;
        if(typeof ui.fen === 'string') {
            savedPositionValid = chess.load(ui.fen);
            if(!savedPositionValid) {
                console.error('Invalid saved personality position.');
                error('The saved position was invalid. Using the starting position.');
            }
        }
        if(ui.line !== undefined) {
            const line = ui.line, replay = new Chess();
            const valid = line && typeof line === 'object' && typeof line.start === 'string'
                && Array.isArray(line.moves) && Array.isArray(line.future)
                && line.moves.every(move => typeof move === 'string')
                && line.future.every(move => typeof move === 'string')
                && replay.load(line.start)
                && line.moves.every(move => replay.move(move))
                && replay.fen() === ui.fen;
            const next = valid ? line.future.map(move => replay.move(move)) : [];
            if(valid && next.every(Boolean)) {
                chess.load(line.start);
                for(const move of line.moves) chess.move(move);
                future = next;
            } else {
                console.error('Invalid saved personality move line.');
                restoreWarning = savedPositionValid ? 'The saved move line was invalid. The saved position was restored without it.'
                    : 'The saved position or move line was invalid. Using the starting position.';
            }
        }
        if(ui.orientation === 'black') board.set({ orientation:'black' });
    }
    function error(message) {
        $('personality-error').textContent = message;
        $('personality-error').hidden = !message;
    }
    function invalidateReport() {
        batch = null;
        $('personality-report').hidden = true;
        $('personality-results-actions').hidden = true;
        $('personality-batch-placeholder').hidden = true;
        $('personality-batch-placeholder').classList.remove('is-loading');
        updateABControls();
    }
    function updateABControls() {
        updateHabitVisibility();
        const button = $('personality-ab-save');
        button.hidden = !baselineProfile && !batch;
        button.querySelector('i').className = baselineProfile ? 'bi bi-bookmark-fill' : 'bi bi-bookmark';
        button.setAttribute('aria-pressed', String(Boolean(baselineProfile)));
        const description = baselineProfile ? 'Clear A and return to the normal test' : 'Save this test as A, then edit and test B';
        button.setAttribute('aria-label', description);
        button.title = description;
        const run = $('personality-batch-run');
        const runDescription = baselineProfile ? 'Test B against A' : 'Test personality';
        run.setAttribute('aria-label', runDescription);
        run.title = runDescription;
    }
    function updateHabitVisibility() {
        $('personality-batch-habits-option').hidden = !profile.mistakes && !baselineProfile?.mistakes;
        $('personality-guide-habits').hidden = !profile.mistakes;
    }
    function save() { invalidateReport(); autofit?.invalidate(); onChange(structuredClone(profile)); updateSummary(); }
    function updateEngineReminder() {
        const reminder = $('personality-engine-reminder');
        const recommendation = profile.estimate?.recommendation;
        const candidates = recommendation?.settings?.candidates;
        const guideCandidates = $('personality-guide-candidates');
        guideCandidates.hidden = !Number.isSafeInteger(candidates) || candidates < 1;
        guideCandidates.textContent = guideCandidates.hidden ? ''
            : ` Your Auto-fit recommends ${number(candidates)} move suggestion${candidates === 1 ? '' : 's'}.`;
        if(typeof recommendation?.engine !== 'string' || !recommendation.engine.trim()) {
            const placeholder = document.createElement('p');
            placeholder.textContent = 'Apply or import a fit to see its engine setup here.';
            reminder.replaceChildren(placeholder);
            return;
        }
        const settings = recommendation.settings || {}, options = settings.options || {};
        const intro = document.createElement('p'), details = document.createElement('details');
        const expanded = reminder.querySelector('details')?.open || false;
        const summary = document.createElement('summary'), paragraph = document.createElement('p');
        details.open = expanded;
        summary.textContent = 'Setup details';
        const text = (node, value) => node.append(document.createTextNode(value));
        const link = (node, label, key) => {
            const anchor = document.createElement('a');
            anchor.href = `../../../app/?shl=${key}`;
            anchor.target = '_blank';
            anchor.rel = 'noopener noreferrer';
            anchor.textContent = label;
            node.append(anchor);
        };
        const setting = (node, label, key) => {
            text(node, '"');
            if(key) link(node, label, key);
            else text(node, label);
            text(node, '"');
        };
        const validNumber = value => typeof value === 'number' && Number.isFinite(value);
        text(intro, 'For this fit, use ');
        link(intro, recommendation.engine, 'chessEngine');
        if(recommendation.engine !== 'Maia 3') {
            if(validNumber(settings.limits?.nodes)) text(intro, ` with ${number(settings.limits.nodes)} nodes`);
            else if(validNumber(settings.limits?.movetimeMs)) text(intro, ` with ${number(settings.limits.movetimeMs)} ms per move`);
            else if(validNumber(settings.depth)) {
                text(intro, ' at ');
                setting(intro, 'Depth');
                text(intro, ` ${number(settings.depth)}`);
            }
        }
        if(validNumber(settings.candidates)) text(intro, `, using ${number(settings.candidates)} candidates`);
        text(intro, '.');

        text(paragraph, 'Select the engine first');
        if(recommendation.engine === 'Maia 3' && validNumber(settings.elo)) {
            text(paragraph, ', then set ');
            setting(paragraph, 'Engine Elo', 'engineElo');
            text(paragraph, ` and `);
            setting(paragraph, 'Enemy Elo', 'engineEnemyElo');
            text(paragraph, ` to ${number(settings.elo)}`);
        } else if(recommendation.engine === 'Fusion') {
            const fields = ['UCI_Elo', 'Enemy_Elo', 'Personality', 'Stockfish Weight', 'Score Window', 'Max Centipawn Loss',
                'MultiPV', 'Candidate Moves', 'Personal Variation', 'Randomness'];
            const otherDefaults = { 'Maia Temperature':100, 'Personality Strength':100,
                'Human Plausibility':50, 'Tactical Safety':true, 'Top P':95, 'Random Seed':0 };
            fields.push(...Object.keys(otherDefaults).filter(key => options[key] !== undefined && options[key] !== otherDefaults[key]));
            const values = fields.filter(key => typeof options[key] === 'string' || typeof options[key] === 'boolean' || validNumber(options[key]));
            if(!validNumber(options.MultiPV) && validNumber(settings.candidates)) values.push('MultiPV');
            if(values.length) {
                text(paragraph, '. After starting a board, enable ');
                setting(paragraph, 'Advanced Elo', 'enableAdvancedElo');
                text(paragraph, ' and set the Fusion options to ');
                values.forEach((key, index) => {
                    if(index) text(paragraph, index === values.length - 1 ? ' and ' : ', ');
                    setting(paragraph, key);
                    text(paragraph, ` ${key === 'MultiPV' && !validNumber(options.MultiPV) ? settings.candidates : options[key]}`);
                });
                if(Object.keys(otherDefaults).every(key => options[key] === otherDefaults[key]))
                    text(paragraph, ' (other Fusion style options use their defaults)');
            }
        }
        const advancedCandidates = recommendation.engine === 'Fusion'
            || validNumber(settings.limits?.nodes) || validNumber(settings.limits?.movetimeMs);
        if(validNumber(settings.candidates) && !advancedCandidates) {
            text(paragraph, ', and set ');
            setting(paragraph, 'Move suggestions', 'moveSuggestionAmount');
            text(paragraph, ` to ${number(settings.candidates)}`);
            if(recommendation.engine !== 'Maia 3') {
                text(paragraph, ' (or ');
                setting(paragraph, 'MultiPV');
                text(paragraph, ' in ');
                setting(paragraph, 'Advanced Elo', 'enableAdvancedElo');
                text(paragraph, ')');
            }
        }
        if(validNumber(settings.limits?.nodes) || validNumber(settings.limits?.movetimeMs)) {
            text(paragraph, '. For the fit search limit, enable ');
            setting(paragraph, 'Advanced Elo', 'enableAdvancedElo');
            text(paragraph, ', choose ');
            setting(paragraph, validNumber(settings.limits?.nodes) ? 'Depth / nodes' : 'Engine movetime');
            text(paragraph, ' and set ');
            setting(paragraph, validNumber(settings.limits?.nodes) ? 'Search Nodes' : 'Engine movetime (ms)');
            text(paragraph, ` to ${number(validNumber(settings.limits.nodes) ? settings.limits.nodes : settings.limits.movetimeMs)}`);
            if(validNumber(settings.candidates)) {
                text(paragraph, ', then set ');
                setting(paragraph, 'MultiPV');
                text(paragraph, ` to ${number(settings.candidates)}`);
            }
        } else if(recommendation.engine !== 'Maia 3' && validNumber(settings.depth)) {
            text(paragraph, '. For depth searches, use ');
            setting(paragraph, 'Depth / nodes');
            text(paragraph, ' with ');
            setting(paragraph, 'Search Nodes');
            text(paragraph, ' set to 0 when using ');
            setting(paragraph, 'Advanced Elo', 'enableAdvancedElo');
        }
        if(recommendation.engine.startsWith('Stockfish')) {
            text(paragraph, '. The fit used unlimited strength. With ');
            setting(paragraph, 'Advanced Elo', 'enableAdvancedElo');
            text(paragraph, ' off, set ');
            setting(paragraph, 'Engine Elo', 'engineElo');
            text(paragraph, ' to 3200. With it on, set ');
            setting(paragraph, 'UCI_LimitStrength');
            text(paragraph, ' to false and ');
            setting(paragraph, 'Skill Level');
            text(paragraph, ' to 20 in the engine options');
        }
        text(paragraph, '. Editing the personality can change the match.');
        details.append(summary, paragraph);
        reminder.replaceChildren(intro, details);
    }
    $('personality-setup-details-link').addEventListener('click', () => {
        const details = $('personality-engine-reminder').querySelector('details');
        if(details) details.open = true;
    });
    function historyFens() {
        const replay = new Chess(chess.header().FEN || startFen), history = [];
        for(const move of chess.history({ verbose: true })) { history.push(replay.fen()); replay.move(move); }
        return history;
    }
    function desiredEngineKey() {
        const recommendation = profile.estimate?.recommendation;
        if(recommendation?.engine === 'Fusion') return JSON.stringify(['fusion', recommendation.settings?.options]);
        if(profile.policyWeight > 0) return `maia:${recommendation?.settings?.elo ?? 1500}`;
        return JSON.stringify(['stockfish', recommendation?.settings?.engine,
            recommendation?.settings?.threads, recommendation?.settings?.hashMb]);
    }
    function updateSummary() {
        updateHabitVisibility();
        updateLearned();
        updateEngineReminder();
        autofit?.syncTolerance();
        const rules = personalityRules.filter(rule => profile.weights[rule.id]).length;
        const parts = [`${rules} ${rules === 1 ? 'rule' : 'rules'}`,
            profile.repertoire?.length ? `${number(profile.repertoire.length)} ${profile.repertoire.length === 1 ? 'position' : 'positions'}` : null].filter(Boolean);
        if(profile.strength === 0) parts.push('influence off');
        else if(!rules && !profile.model && !profile.repertoire?.length) parts.push('neutral choices');
        $('personality-summary').textContent = parts.join(' | ');
        $('personality-summary').classList.add('maia-field-label');
        const details = ['Rules are slider settings. Positions remember opening moves from games.'];
        const preset = Object.values(studioPresets).find(preset => preset.name === profile.name);
        if(preset?.description) details.push(preset.description);
        if(profile.model) details.push(`This personality also has learned style${profile.modelWeight === 0 ? ', currently off' : ''}.`);
        if(profile.mistakes) details.push('It has learned mistake rates for Follow personality habits.');
        settingHelp($('personality-summary'), $('personality-export'), details.join(' '));
    }
    function updateLearned() {
        learned.hidden = !profile.mistakes;
        if(learned.hidden) return;
        const rates = mistakeSelectionWeights(profile.mistakes, chess.fen());
        const labels = ['Best', 'Safe', 'Mistake', 'Blunder', 'Missed win', 'Other'];
        const list = document.createElement('span');
        list.className = 'personality-learned-rates';
        list.setAttribute('role', 'table');
        list.setAttribute('aria-label', 'Learned rates for this board');
        mistakeCategories.forEach((category, index) => {
            const item = document.createElement('span'), label = document.createElement('span'), value = document.createElement('span');
            item.setAttribute('role', 'row');
            label.setAttribute('role', 'rowheader');
            value.setAttribute('role', 'cell');
            label.textContent = labels[index];
            value.textContent = `${rates[category].toFixed(2).replace(/\.?0+$/, '')}%`;
            item.append(label, value); list.append(item);
        });
        const note = document.createElement('span');
        note.className = 'personality-learned-note';
        note.textContent = 'Turn on Follow personality habits in Funneling, or check "Include learned mistake rates" in the "Test personality" tool at the bottom right.';
        learnedHelp.tip.replaceChildren(list, note);
    }
    function customizePreset() {
        const preset = studioPresets[$('personality-preset').value];
        if(preset && profile.name === preset.name) {
            profile.name = 'Custom';
            $('personality-title').value = profile.name;
        }
        $('personality-preset').value = '';
    }
    function slider(container, id, label, value, min, max, help, set, defaultValue = 0) {
        const row = document.createElement('div');
        row.className = 'personality-control';
        const text = document.createElement('label');
        text.htmlFor = `personality-rule-${id}`;
        text.textContent = label;
        const heading = document.createElement('span');
        heading.className = 'maia-field-label';
        heading.append(text);
        const input = document.createElement('input');
        input.id = text.htmlFor;
        input.type = 'range';
        input.className = 'book-move-weight';
        input.min = min; input.max = max; input.step = 1; input.value = value;
        settingHelp(heading, input, help);
        const lastSpace = label.lastIndexOf(' ');
        const ending = document.createElement('span');
        ending.className = 'personality-label-ending';
        if(lastSpace < 0) ending.append(text);
        else {
            text.textContent = label.slice(0, lastSpace + 1);
            const lastWord = document.createElement('label');
            lastWord.htmlFor = input.id;
            lastWord.textContent = label.slice(lastSpace + 1);
            ending.append(lastWord);
        }
        ending.append(heading.querySelector('.maia-field-help'));
        heading.append(ending);
        const output = document.createElement('output');
        output.htmlFor = input.id;
        const track = document.createElement('div'), markerRange = document.createElement('span'), marker = document.createElement('span');
        track.className = 'personality-slider-track';
        markerRange.className = 'personality-default-range';
        marker.className = 'personality-default-marker';
        marker.setAttribute('aria-hidden', 'true');
        const reference = () => {
            if(!baselineProfile) return defaultValue;
            if(id === 'depth') return baselineProfile.depth ?? 5;
            if(id === 'strength' || id === 'tolerance') return baselineProfile[id];
            if(id === 'engineWeight' || id === 'modelWeight') return baselineProfile[id] ?? 100;
            if(id.startsWith('phase-')) return baselineProfile.phases[Number(id.slice(6))];
            return baselineProfile.weights[id] ?? 0;
        };
        const trackPosition = value => {
            if(value === min) return '0%';
            if(value === max) return '100%';
            const fraction = (value - min) / (max - min);
            return `calc(${fraction * 100}% + ${9 - fraction * 18}px)`;
        };
        const update = () => {
            const current = Number(input.value);
            const referenceValue = reference();
            output.value = input.value;
            input.dataset.default = referenceValue;
            marker.style.left = `${(referenceValue - min) / (max - min) * 100}%`;
            input.style.setProperty('--range-start', trackPosition(Math.min(current, referenceValue)));
            input.style.setProperty('--range-end', trackPosition(Math.max(current, referenceValue)));
            input.style.setProperty('--range-tone', current < referenceValue ? '#c64b4b' : positiveTone);
        };
        let dragging = false, gesture = null;
        input.addEventListener('pointerdown', () => dragging = true);
        input.addEventListener('pointerup', () => dragging = false);
        input.addEventListener('pointercancel', () => dragging = false);
        input.addEventListener('blur', () => { if(!gesture) dragging = false; });
        input.addEventListener('input', () => {
            autofit?.invalidate();
            const snap = (max - min) * Math.min(0.04, 10 / Math.max(1, input.getBoundingClientRect().width));
            const referenceValue = reference();
            if(dragging && Math.abs(Number(input.value) - referenceValue) <= snap) input.value = referenceValue;
            update(); set(Number(input.value));
            if(id === 'tolerance') autofit?.syncTolerance();
            rerank();
        });
        input.addEventListener('change', () => { customizePreset(); save(); });
        input.addEventListener('dblclick', () => {
            if(input.disabled) return;
            const referenceValue = reference();
            input.value = referenceValue; update(); set(referenceValue); customizePreset(); save(); rerank();
        });
        const touch = document.createElement('span');
        touch.className = 'personality-slider-touch';
        touch.setAttribute('aria-hidden', 'true');
        const moveTouch = x => {
            if(input.disabled) return;
            const rect = input.getBoundingClientRect();
            const fraction = Math.max(0, Math.min(1, (x - rect.left - 9) / Math.max(1, rect.width - 18)));
            const value = Math.round(min + fraction * (max - min));
            if(value !== Number(input.value)) {
                input.value = value;
                input.dispatchEvent(new Event('input', { bubbles:true }));
            }
        };
        touch.addEventListener('pointerdown', event => {
            if(input.disabled || !event.isPrimary || event.button !== 0) return;
            gesture = { id:event.pointerId, x:event.clientX, y:event.clientY, value:input.value, direction:null };
            dragging = true;
            touch.setPointerCapture(event.pointerId);
        });
        touch.addEventListener('pointermove', event => {
            if(input.disabled || !gesture || gesture.id !== event.pointerId) return;
            const dx = Math.abs(event.clientX - gesture.x), dy = Math.abs(event.clientY - gesture.y);
            if(!gesture.direction && Math.max(dx, dy) >= 8) gesture.direction = dx > dy ? 'horizontal' : 'vertical';
            if(gesture.direction === 'horizontal') moveTouch(event.clientX);
        });
        const endTouch = event => {
            if(!gesture || gesture.id !== event.pointerId) return;
            if(input.disabled) { gesture = null; dragging = false; return; }
            if(event.type === 'pointerup' && !gesture.direction
                && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < 8) moveTouch(event.clientX);
            if(input.value !== gesture.value) {
                input.focus({ preventScroll:true });
                input.dispatchEvent(new Event('change', { bubbles:true }));
            }
            gesture = null;
            dragging = false;
        };
        touch.addEventListener('pointerup', endTouch);
        touch.addEventListener('pointercancel', endTouch);
        touch.addEventListener('dblclick', () => input.dispatchEvent(new MouseEvent('dblclick', { bubbles:true })));
        sliderReferences.set(id, update);
        update();
        markerRange.append(marker);
        track.append(markerRange, input, touch);
        row.append(heading, track, output);
        container.append(row);
    }
    function renderControls() {
        if(analysisDepth !== currentDepth() || analysisEngineKey !== desiredEngineKey()) {
            controller?.abort(); controller = null;
            engine?.close(); engine = null;
            clearAnalysis(); scheduleAnalysis();
        }
        sliderReferences.clear();
        $('personality-title').value = profile.name;
        $('personality-preset').value = Object.entries(studioPresets).find(([id, preset]) =>
            preset.name === profile.name && profile.strength === 100 && profile.tolerance === 50
            && !profile.model
            && (id !== 'default' || (!profile.repertoire?.length && !profile.mistakes && !profile.legacy && profile.modelWeight === undefined))
            && (profile.engineWeight ?? 100) === defaultEnginePriority
            && profile.phases.every(value => value === 100)
            && Object.keys(profile.weights).every(id => ruleIds.has(id))
            && personalityRules.every(rule => (profile.weights[rule.id] || 0) === (preset.weights[rule.id] || 0)))?.[0] || '';
        $('personality-main-controls').replaceChildren();
        slider($('personality-main-controls'), 'depth', 'Depth', currentDepth(), 1, 18,
            'Search depth in half-moves for board analysis and test games. Saved with the personality for ordinary chess depth searches in the app. Node, movetime and infinite searches keep their own limits. Higher values can take much longer. Auto-fit starts near the player rating when available and compares nearby depths on validation games.',
            value => {
                profile.depth = value;
                controller?.abort(); controller = null;
                engine?.close(); engine = null;
                clearAnalysis(); scheduleAnalysis();
            }, 5);
        slider($('personality-main-controls'), 'strength', 'Influence', profile.strength, 0, 100, 'Overall personality strength. For example, 50 halves the style bias and the effect of lowering Engine priority. At 0, the personality is off. Remembered openings can still take priority above 0.', value => profile.strength = value, 100);
        slider($('personality-main-controls'), 'tolerance', 'Max loss (cp)', profile.tolerance, 0, maxPersonalityTolerance, 'Style choices stay within this many centipawns of the engine best. Auto-fit has its own Max loss ceiling. For example, 50 cp is about half a pawn, while 1,000 can allow a very weak move. A higher limit gives preferences room but does not force weaker moves. Including learned mistake rates can sample worse categories outside this style limit. Maia has no searched per-move cp scores, and Fusion fallback can bypass tactical safety. Mate and unscored moves keep engine order.', value => profile.tolerance = value, 50);
        slider($('personality-main-controls'), 'engineWeight', 'Engine priority', profile.engineWeight ?? 100, 0, 100,
            'Balances engine evaluation against style. At 100, the full evaluation gap matters. The default 25 gives style more say. At 0, the gap is ignored when Influence and the current phase are at 100. Max loss still limits which moves are eligible.', value => profile.engineWeight = value, defaultEnginePriority);
        if(profile.model) slider($('personality-main-controls'), 'modelWeight', 'Learned style', profile.modelWeight ?? 100, 0, 100,
            'Scales the learned context model on top of the manual sliders. For example, 0 turns off the model without clearing the sliders or remembered openings.', value => profile.modelWeight = value, 100);
        wingObserver.disconnect();
        const wings = ['basic', 'advanced'].map(side => {
            const rail = document.createElement('div');
            rail.className = `personality-rule-rail personality-rule-rail-${side}`;
            const frame = document.createElement('div');
            frame.className = 'personality-rule-frame';
            const wing = document.createElement('div');
            wing.className = `personality-rule-wing personality-rule-wing-${side}`;
            wing.setAttribute('role', 'region');
            wing.setAttribute('aria-label', side === 'basic' ? 'Personality rules' : 'Position heuristics');
            wing.tabIndex = wideRules.matches ? 0 : -1;
            wing.addEventListener('scroll', () => updateWingFade(wing));
            frame.append(wing);
            rail.append(frame);
            return wing;
        });
        rules.replaceChildren(...wings.map(wing => wing.parentElement.parentElement));
        for(const group of [...new Set(personalityRules.map(rule => rule.group)), 'Phases']) {
            const details = document.createElement('div'), summary = document.createElement('h3'), grid = document.createElement('div');
            details.className = 'personality-rule-group';
            grid.className = 'personality-rule-grid';
            if(group !== 'BinProp' && group !== 'Phases') {
                const jump = document.createElement('button');
                jump.type = 'button';
                jump.className = 'personality-rule-jump';
                jump.textContent = group;
                jump.disabled = !wideRules.matches;
                jump.addEventListener('click', () => {
                    const wing = wings[0];
                    wing.scrollTop += grid.getBoundingClientRect().top - wing.getBoundingClientRect().top - summary.offsetHeight;
                });
                summary.append(jump);
            } else summary.textContent = group === 'Phases' ? 'Style by game phase' : group;
            if(group === 'BinProp') {
                summary.classList.add('maia-field-label');
                grid.id = 'personality-binprop-controls';
                settingHelp(summary, grid, 'BinProp checks geometric position patterns before and after each move. Positive settings favor making a pattern appear or keeping it from disappearing. Negative settings do the opposite. These are hints, not proven tactics.', {
                    href:'https://arxiv.org/abs/2610.23166', label:'Read the BinProp paper'
                });
            }
            details.append(summary, grid);
            if(group === 'Phases') {
                details.classList.add('personality-rule-group-phases');
                const explanations = [
                    'Scales style and engine priority through move 12, unless the position is already an endgame. For example, 0 turns those effects off in openings. Remembered openings can still apply.',
                    'Scales style and engine priority after move 12 while more than six non-pawn pieces remain. For example, 50 halves those effects in middlegames. Remembered openings can still apply.',
                    'Scales style and engine priority when six or fewer knights, bishops, rooks and queens remain across both sides. For example, 0 turns those effects off in endgames. Remembered openings can still apply.'
                ];
                ['Opening', 'Middlegame', 'Endgame'].forEach((label, index) =>
                    slider(grid, `phase-${index}`, label, profile.phases[index], 0, 100,
                        explanations[index], value => profile.phases[index] = value, 100));
            }
            else for(const rule of personalityRules.filter(rule => rule.group === group))
                slider(grid, rule.id, rule.label, profile.weights[rule.id] || 0, -100, 100,
                    rule.help, value => profile.weights[rule.id] = value);
            if(group === 'Phases') wings[1].parentElement.append(details);
            else wings[group === 'BinProp' ? 1 : 0].append(details);
        }
        const basicGroups = [...wings[0].children];
        wings[0].style.setProperty('--bottom-headers', basicGroups.length - 1);
        basicGroups.forEach((group, index) =>
            group.querySelector('h3').style.setProperty('--remaining-groups', basicGroups.length - index - 1));
        for(const wing of wings) {
            wingObserver.observe(wing);
            for(const group of wing.children) wingObserver.observe(group);
            updateWingFade(wing);
        }
        updateSummary();
        const unknown = Object.keys(profile.weights).filter(id => !ruleIds.has(id));
        error(unknown.length ? `${unknown.length} newer rules preserved, but inactive in this version.`
            : profile.legacy?.notice || '');
        rerank();
    }
    function updateAnalysisStatus(analyzing = false) {
        const status = chess.in_checkmate() ? 'Checkmate' : chess.game_over() ? 'Draw'
            : chess.turn() === 'w' ? 'White to move' : 'Black to move';
        const prefix = analyzing ? 'Analyzing'
            : analysisFen === chess.fen() && candidates.length ? (engine?.policyEngine ? `Maia 3 Elo ${engine.elo}` : `Depth ${currentDepth()}`) : '';
        $('personality-analysis-status').textContent = prefix && !chess.game_over() ? `${prefix} (${status})` : status;
    }
    function boardUpdate() {
        updateLearned();
        const dests = new Map();
        for(const move of chess.moves({ verbose: true })) {
            if(!dests.has(move.from)) dests.set(move.from, []);
            dests.get(move.from).push(move.to);
        }
        board.set({ fen: chess.fen(), turnColor: chess.turn() === 'w' ? 'white' : 'black',
            check: chess.in_check(), movable: { color: busy ? undefined : chess.turn() === 'w' ? 'white' : 'black', dests } });
        $('personality-fen').value = chess.fen();
        $('personality-fen').removeAttribute('aria-invalid'); $('personality-fen').setCustomValidity('');
        $('personality-back').disabled = busy || !chess.history().length;
        $('personality-play').disabled = busy || (!future.length && !candidates.length);
        if(chess.game_over()) setAnalysisLoading(false);
        updateAnalysisStatus();
        saveSettings();
        scheduleAnalysis();
    }
    function scheduleAnalysis() {
        clearTimeout(analysisTimer);
        if(busy || $('personality-panel').hidden || chess.game_over()) return;
        analysisTimer = setTimeout(() => { if(!busy && analysisFen !== chess.fen()) analyze(); }, 220);
    }
    function clearAnalysis() {
        candidates = []; analysisFen = null; analysisDepth = null; analysisEngineKey = null;
        updateAnalysisStatus();
        $('personality-board').querySelector('.book-promotion')?.remove();
        const moves = $('personality-moves');
        if(chess.game_over()) {
            moves.replaceChildren();
        }
        setAnalysisLoading(!chess.game_over());
        $('personality-play').disabled = true;
        board.setAutoShapes([]);
        $('personality-board').querySelector('.book-arrows').replaceChildren();
    }
    function setAnalysisLoading(loading) {
        const moves = $('personality-moves');
        moves.parentElement.classList.toggle('analysis-loading', loading);
        moves.classList.toggle('analysis-pending', loading && moves.children.length > 0);
        moves.inert = loading;
        if(loading) moves.setAttribute('aria-busy', 'true');
        else moves.removeAttribute('aria-busy');
    }
    function play(from, to) {
        if(busy) return boardUpdate();
        const promotions = chess.moves({ verbose: true }).filter(move => move.from === from && move.to === to && move.promotion);
        if(promotions.length) {
            const overlay = document.createElement('div');
            overlay.className = 'book-promotion';
            overlay.setAttribute('role', 'dialog');
            overlay.setAttribute('aria-label', 'Choose promotion');
            promotions.forEach((move, index) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = `book-promotion-piece ${move.color}${move.promotion}`;
                button.ariaLabel = `Promote to ${move.promotion}`;
                button.style.left = `${(to.charCodeAt(0) - 97) * 12.5}%`;
                button.style.top = `${(move.color === 'w' ? index : 7 - index) * 12.5}%`;
                button.onclick = () => { future = []; chess.move({ from, to, promotion: move.promotion }); overlay.remove(); clearAnalysis(); boardUpdate(); };
                overlay.append(button);
            });
            overlay.addEventListener('keydown', event => { if(event.key === 'Escape') { overlay.remove(); boardUpdate(); } });
            $('personality-board').append(overlay);
            overlay.querySelector('button').focus();
            return;
        }
        if(!chess.move({ from, to })) error('Illegal move.');
        else { future = []; }
        clearAnalysis();
        boardUpdate();
    }
    function fitPersonalityMoves() {
        const moves = $('personality-moves'), region = moves.parentElement;
        if(!region.clientWidth || !region.clientHeight) return;
        const rows = [...moves.children];
        for(const row of rows) row.hidden = false;
        const style = getComputedStyle(region);
        const limit = region.getBoundingClientRect().bottom - parseFloat(style.borderBottomWidth) - parseFloat(style.paddingBottom);
        let full = false;
        for(const row of rows) {
            if(full || row.getBoundingClientRect().bottom > limit + 0.1) full = true;
            row.hidden = full;
        }
    }
    function rerank() {
        if(!candidates.length || analysisFen !== chess.fen()) return;
        const ranked = rankPersonality(profile, analysisFen, candidates, { history: historyFens() });
        $('personality-moves').replaceChildren();
        const notation = new Chess(analysisFen);
        for(const [index, candidate] of ranked.entries()) {
            const move = notation.move({ from: candidate.code.slice(0, 2), to: candidate.code.slice(2, 4), promotion: candidate.code[4] });
            notation.undo();
            const row = document.createElement('li');
            row.className = 'personality-candidate';
            row.setAttribute('aria-current', String(index === 0));
            const button = document.createElement('button');
            button.type = 'button'; button.className = 'book-move-san'; button.textContent = move.san;
            button.disabled = busy;
            button.onclick = () => { future = []; chess.move(move); clearAnalysis(); boardUpdate(); };
            const score = document.createElement('small');
            score.textContent = candidate.mate != null ? `M${candidate.mate}` : String(candidate.cp);
            const bias = document.createElement('small');
            bias.textContent = `${candidate.personality?.bias >= 0 ? '+' : ''}${(candidate.personality?.bias || 0).toFixed(1)}`;
            score.title = 'Original engine evaluation in centipawns. 100 cp is about one pawn.';
            bias.title = 'Personality preference bonus in centipawns. +2.8 style adds 2.8 cp to ranking, not to the engine evaluation. Sliders update this immediately.';
            row.title = candidate.repertoire ? `PGN repertoire (${candidate.repertoire.count}/${candidate.repertoire.total})`
                : candidate.personality?.reasons.map(item => item.label).join(', ') || 'Engine choice';
            row.append(button, score, bias); $('personality-moves').append(row);
        }
        fitPersonalityMoves();
        setAnalysisLoading(false);
        fitBookArrows($('personality-board'));
        const arrows = ranked.slice(0, 3).map((candidate, index) => {
            const scale = [1, 0.75, 0.55][index];
            const arrow = bookArrow(candidate.code, board.state.orientation, moveArrowConfig('book', positiveTone, [0.75, 0.55, 0.4][index], scale));
            arrow.style.strokeWidth = `${0.5 * scale}%`;
            return arrow;
        });
        $('personality-board').querySelector('.book-arrows').replaceChildren(...arrows.reverse());
        $('personality-play').disabled = busy;
    }
    function setBusy(value) {
        busy = value;
        $('personality-panel').setAttribute('aria-busy', String(value));
        for(const input of $('personality-panel').querySelectorAll('input, select, button:not(.maia-field-help > button)')) {
            if(!input.closest('#personality-batch-placeholder')) input.disabled = value;
        }
        $('personality-stop').disabled = !value;
        $('personality-stop').hidden = !value || activeJob !== 'batch';
        document.dispatchEvent(new Event('booksmith-personality-busy'));
        boardUpdate();
        if(!value) {
            $('personality-results-json').disabled = !batch;
            $('personality-results-pgn').disabled = !batch;
            $('personality-play').disabled = !future.length && !candidates.length;
        }
    }
    async function analyze() {
        clearTimeout(analysisTimer);
        if(busy || chess.game_over() || $('personality-panel').hidden) return;
        if(controller) { controller.abort(); engine?.close(); engine = null; }
        error('');
        clearAnalysis();
        const request = new AbortController(), fen = chess.fen();
        controller = request;
        updateAnalysisStatus(true);
        try {
            const key = desiredEngineKey();
            if(!engine) {
                const recommendation = profile.estimate?.recommendation;
                if(recommendation?.engine === 'Fusion') {
                    if(!recommendation.settings?.options || typeof recommendation.settings.options !== 'object'
                        || Array.isArray(recommendation.settings.options)) throw new Error('The saved Fusion recommendation has invalid options.');
                    const { PersonalityFusion } = await import('./personalityFusion.js');
                    const adapter = await navigator.gpu?.requestAdapter();
                    if(controller !== request) return;
                    engine = new PersonalityFusion({ provider:adapter ? 'webgpu' : 'wasm', options:recommendation.settings.options });
                } else if(profile.policyWeight > 0) {
                    const { PersonalityMaia } = await import('./personalityMaia.js');
                    const adapter = await navigator.gpu?.requestAdapter();
                    if(controller !== request) return;
                    engine = new PersonalityMaia({ provider:adapter ? 'webgpu' : 'wasm', elo:recommendation?.settings?.elo ?? 1500 });
                } else engine = new PersonalityEngine(profile.estimate?.recommendation?.settings?.engine ? {
                    engine:profile.estimate.recommendation.settings.engine,
                    threads:profile.estimate.recommendation.settings.threads,
                    hashMb:profile.estimate.recommendation.settings.hashMb
                } : {});
            }
            const result = await engine.search(fen, { amount: Math.min(profile.estimate?.recommendation?.settings?.candidates ?? 18, chess.moves().length),
                depth: currentDepth(), newGame:false, signal: request.signal, history:historyFens() });
            if(controller !== request || fen !== chess.fen()) return;
            analysisFen = fen; analysisDepth = currentDepth(); analysisEngineKey = key; candidates = result;
        } catch(failure) {
            if(controller === request) {
                if(failure.name !== 'AbortError') { console.error('Personality analysis failed:', failure); error(failure.message); }
                engine?.close(); engine = null;
            }
        } finally {
            if(controller === request) {
                controller = null;
                updateAnalysisStatus();
                rerank();
                if(fen === chess.fen() && !candidates.length) {
                    $('personality-moves').replaceChildren();
                    setAnalysisLoading(false);
                }
            }
        }
    }
    function download(data, extension, name = profile.name) {
        const link = document.createElement('a');
        const url = URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' }));
        link.href = url;
        link.download = `${name.replace(/[\\/:*?"<>|]/g, '-')}.${extension}`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    function statsGrid(items, prefix) {
        const grid = document.createElement('div');
        grid.className = 'personality-report-grid';
        for(const [index, item] of items.entries()) {
            if(!item) continue;
            const [label, value, explanation, direction] = item;
            const cell = document.createElement('span'), strong = document.createElement('strong');
            strong.textContent = value; cell.append(strong);
            if(direction) {
                cell.classList.add(`personality-feature-${direction}`);
                strong.classList.add('personality-feature-value');
                const description = document.createElement('span');
                description.className = 'personality-stat-direction';
                description.textContent = ` ${direction === 'unchanged' ? 'unchanged from' : `${direction} than`} saved A`;
                cell.append(description);
            }
            if(explanation) {
                const heading = document.createElement('div');
                heading.className = 'personality-stat-label';
                heading.id = `${prefix}-${index}`;
                const labelText = document.createElement('span');
                labelText.textContent = label;
                heading.append(labelText);
                settingHelp(heading, heading, explanation, undefined, { aboveElement:document.querySelector('.personality-bench') });
                cell.append(heading);
            } else cell.append(document.createTextNode(label));
            grid.append(cell);
        }
        return grid;
    }
    function stats(items, prefix) {
        $('personality-report').replaceChildren(statsGrid(items, prefix));
        $('personality-report').hidden = false;
    }
    function batchStats(values, comparison = false, counts = null, unfinished = null, styleFit = null, directions = []) {
        const countText = counts ? ` ${counts.changed} of ${counts.choices} moves differed.` : '';
        const differenceNote = ' The value is from B. The arrow shows whether it is higher or lower than the saved A test, not whether it is better or worse. These are separate batches, not paired games. Different positions, sample sizes or test settings can affect the comparison.';
        return [
            comparison
                ? ['A/B', values[0], "The percentage of moves where B picked a different move from A on the same positions and engine candidates." + countText + " The games follow B's moves against Base, so these positions are not a neutral or complete sample."]
                : ['Changed', values[0], "The percentage of personality moves that differ from the engine's top choice in the same position." + countText + " More changes do not necessarily mean a better personality."],
            ['Loss', values[1], "Average evaluation difference between the engine's top move and the personality's choice. For example, 10 cp is about one tenth of a pawn per move. This is a shallow engine estimate, not a measure of playing strength. Moves without numeric evaluations add zero to the average." + (comparison ? differenceNote : ''), directions[0]],
            unfinished === 0 ? null : ['Unfinished', values[2], 'Games that reached the move limit without a result. They still contribute their played moves to the comparisons, but are excluded from Win %.' + (comparison ? ' This counts B games.' : '')],
            ['Win %', values[3], 'The percentage of finished games the personality won against Base. Draws count as games, not wins. Unfinished games are excluded. This is not a personality quality score.' + (comparison ? differenceNote : ''), directions[1]],
            ['Style fit', values[4],
                "For each move, compares its personality preference score with the scores of the engine's searched candidates inside Max loss. A move between the least- and most-favored options earns proportional credit, so similarly favored moves count similarly. Positions with no score difference are skipped. It does not judge which moves a human would consider good."
                + ` Across ${styleFit?.choices ?? 0} decisions.`
                + (comparison ? differenceNote : ''), directions[2]]
        ];
    }
    function summarizeBatch(result) {
        const finished = result.games.filter(game => game.score !== null);
        return {
            loss: !result.policyEngine && result.choices && Number.isFinite(result.cpLoss) ? result.cpLoss : null,
            win: finished.length ? finished.filter(game => game.score === 1).length / finished.length * 100 : null,
            fit: Number.isFinite(result.styleFit?.score) ? result.styleFit.score * 100 : null
        };
    }
    function statDirection(value, baseline, digits) {
        if(value == null || baseline == null) return null;
        const current = Number(value.toFixed(digits)), saved = Number(baseline.toFixed(digits));
        return current > saved ? 'higher' : current < saved ? 'lower' : 'unchanged';
    }
    function batchTable(result) {
        const comparison = result ? result.comparison : baselineProfile;
        const metrics = result && (result.comparison
            ? Object.fromEntries(Object.entries(result.comparison.metrics).map(([id, values]) =>
                [id, { personality:values.b, neutral:values.a }]))
            : result.metrics);
        const base = comparison ? 'A' : 'base';
        const region = document.createElement('div'), table = document.createElement('table');
        region.className = 'personality-batch-table-scroll';
        if(result) {
            region.tabIndex = 0;
            region.setAttribute('role', 'region');
            region.setAttribute('aria-label', 'Test feature results');
        } else table.inert = true;
        table.className = 'personality-report-table';
        const reference = result?.comparison?.profileA || baselineProfile;
        const hasModel = profile.model || comparison && reference?.model;
        const weighted = rule => Boolean(profile.weights[rule.id] || comparison && reference?.weights[rule.id]);
        const shownRules = personalityRules.filter(weighted);
        if(hasModel && shownRules.length < 8) {
            const extras = personalityRules.filter(rule => !rule.motif && !weighted(rule));
            if(result) extras.sort((a, b) =>
                Math.abs(metrics[b.id].personality - metrics[b.id].neutral)
                    - Math.abs(metrics[a.id].personality - metrics[a.id].neutral));
            shownRules.push(...extras.slice(0, 8 - shownRules.length));
        }
        shownRules.sort((a, b) => featureType(a) - featureType(b));
        region.hidden = shownRules.length === 0 || Boolean(result?.comparison && !result.comparison.choices);
        const displayed = result ? shownRules.map(rule => {
            const { personality, neutral } = metrics[rule.id];
            const event = eventFeatures.has(rule.id), weighted = weightedFeatures.has(rule.id);
            const comparison = event ? eventRate(personality)
                : neutral === 0
                ? (!weighted ? featurePoints(personality, true) : personality === 0 ? 'None' : featurePoints(personality))
                : featureChange(personality, neutral);
            return [comparison, event ? eventRate(neutral) : featurePoints(neutral)];
        }) : [];
        region.style.setProperty('--personality-value-width', `${Math.max(6, ...displayed.map(values => values[0].length))}ch`);
        let body, headerIds;
        for(const [ruleIndex, rule] of shownRules.entries()) {
            if(!ruleIndex || featureType(rule) !== featureType(shownRules[ruleIndex - 1])) {
                body = document.createElement('tbody');
                const group = document.createElement('tr'), type = featureTypes[featureType(rule)];
                group.className = 'personality-feature-group-heading';
                headerIds = type.headers.map(([id, label, explanation]) => {
                    const cell = document.createElement('th');
                    if(comparison && id === 'change') {
                        label = type.id === 'events' ? 'B %' : 'B change';
                        explanation = type.id === 'events'
                            ? "The percentage of B's moves with this event on the positions played by B. The arrow shows whether it is higher or lower than A."
                            : type.id === 'weighted'
                                ? "B's average signal compared with A on the same positions. If A is zero, B's points per 100 moves are shown instead."
                                : "B's average position change compared with A on the same positions, as a percentage of A's magnitude. If A is zero, B's points per 100 moves are shown instead.";
                    } else if(comparison && id === 'neutral') {
                        label = type.id === 'events' ? 'A %' : 'A pts';
                        explanation = type.id === 'events'
                            ? "A's event rate on the positions played by B."
                            : "A's average normalized feature points per 100 moves on the positions played by B. These are not chess points.";
                    }
                    cell.scope = 'col'; cell.textContent = label;
                    cell.id = `personality-batch-${type.id}-${id}${result ? '' : '-placeholder'}`;
                    settingHelp(cell, cell, explanation, undefined, { aboveElement:document.querySelector('.personality-bench') });
                    cell.querySelector('button').setAttribute('aria-label', `Help for ${type.headers[0][1]}: ${label}`);
                    group.append(cell);
                    return cell.id;
                });
                body.append(group); table.append(body);
            }
            const row = document.createElement('tr');
            row.className = 'personality-feature-row';
            const values = result ? [rule.label, ...displayed[ruleIndex]]
                : [rule.label, '0.000', '0.000'];
            for(const [index, value] of values.entries()) {
                const cell = document.createElement('td');
                cell.setAttribute('headers', headerIds[index]);
                if(index === 0) {
                    const name = document.createElement('span');
                    name.className = 'personality-feature-name';
                    name.textContent = value;
                    cell.append(name);
                    cell.id = `personality-batch-rule-${ruleIndex}${result ? '' : '-placeholder'}`;
                    settingHelp(cell, cell, rule.help, undefined, { aboveElement:document.querySelector('.personality-bench') });
                } else if(result && index === 1) {
                    const event = eventFeatures.has(rule.id);
                    const weighted = weightedFeatures.has(rule.id);
                    const values = metrics[rule.id];
                    const difference = values.personality - values.neutral;
                    const direction = difference > 0 ? 'higher' : difference < 0 ? 'lower' : 'unchanged';
                    cell.className = `personality-feature-${direction}`;
                    const description = event
                        ? `${value} of ${comparison ? 'B' : 'personality'} moves, ${direction === 'unchanged' ? 'same as' : direction + ' than'} ${base}`
                        : weighted
                            ? `${values.neutral === 0 ? (values.personality === 0 ? 'Both signals are zero' : `${comparison ? 'A' : 'Base'} signal is zero, percentage change unavailable`) : value + ` compared with ${base} average signal`}, ${featurePoints(values.personality)} feature points per 100 ${comparison ? 'B' : 'personality'} moves, ${direction === 'unchanged' ? 'same as' : direction + ' than'} ${base}`
                            : `${values.neutral === 0 ? `${comparison ? 'A' : 'Base'} average change is zero, percentage change unavailable` : value + ` compared with ${base} average change`}, ${featurePoints(values.personality, true)} feature points per 100 ${comparison ? 'B' : 'personality'} moves, ${direction === 'unchanged' ? 'same as' : direction + ' than'} ${base}`;
                    cell.setAttribute('aria-label', description);
                    cell.title = description;
                    const number = document.createElement('span');
                    number.className = 'personality-feature-value';
                    number.textContent = value;
                    cell.append(number);
                } else cell.textContent = value;
                row.append(cell);
            }
            body.append(row);
        }
        region.append(table);
        return region;
    }
    function renderBatchPlaceholder() {
        const placeholder = $('personality-batch-placeholder');
        placeholder.querySelector('.personality-report-grid')?.remove();
        placeholder.querySelector('.personality-batch-table-scroll')?.remove();
        const grid = statsGrid(batchStats(['0.0%', '0.0 cp', '0', '100%', '100%'], Boolean(baselineProfile), null, 0,
            { score:0, choices:0 }), 'personality-batch-stat-placeholder');
        grid.inert = true;
        placeholder.prepend(grid, batchTable(null));
        placeholder.hidden = false;
        placeholder.classList.remove('is-loading');
    }
    function reportBatch(result) {
        batch = { ...result, profile: structuredClone(profile), ...(result.comparison
            ? { comparison:{ ...result.comparison, baselineStats:structuredClone(baselineStats) } } : {}) };
        updateABControls();
        const finished = result.games.filter(game => game.score !== null);
        const comparison = result.comparison;
        const summary = summarizeBatch(result);
        const counts = comparison || result;
        const changedPercent = counts.choices ? `${(counts.changed / counts.choices * 100).toFixed(1)}%` : '—';
        const unfinished = result.games.length - finished.length;
        const directions = comparison ? [
            statDirection(summary.loss, baselineStats?.loss, 1),
            statDirection(summary.win, baselineStats?.win, 0),
            statDirection(summary.fit, baselineStats?.fit, 0)
        ] : [];
        stats(batchStats([changedPercent, result.policyEngine ? 'Not measured' : `${result.cpLoss.toFixed(1)} cp`,
            String(unfinished), summary.win == null ? '—' : `${Math.round(summary.win)}%`,
            summary.fit == null ? '—' : `${Math.round(summary.fit)}%`],
            Boolean(comparison), counts, unfinished, result.styleFit, directions),
        'personality-batch-stat');
        $('personality-report').append(batchTable(result));
        $('personality-results-actions').hidden = false;
        $('personality-results-json').disabled = $('personality-results-pgn').disabled = false;
    }
    async function prepareCompletionAudio() {
        try {
            completionAudio ||= new AudioContext();
            await completionAudio.resume();
        } catch(failure) { console.warn('Could not enable the completion sound:', failure); }
    }
    function playCompletionSound() {
        if(completionAudio?.state !== 'running') {
            console.warn('Completion sound is unavailable.');
            return;
        }
        try {
            const tone = completionAudio.createOscillator(), volume = completionAudio.createGain();
            const now = completionAudio.currentTime;
            tone.frequency.value = 880;
            volume.gain.setValueAtTime(0, now);
            volume.gain.linearRampToValueAtTime(0.18, now + 0.02);
            volume.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
            tone.connect(volume); volume.connect(completionAudio.destination);
            tone.onended = () => { tone.disconnect(); volume.disconnect(); };
            tone.start(now); tone.stop(now + 0.7);
        } catch(failure) { console.warn('Could not play the completion sound:', failure); }
    }
    function runJob(data) {
        clearTimeout(analysisTimer);
        controller?.abort(); controller = null; engine?.close(); engine = null;
        activeJob = data.type;
        const run = $('personality-batch-run'), slot = $('personality-batch-slot');
        slot.append($('personality-stop')); run.hidden = true;
        const output = $('personality-batch-output');
        const toggle = document.querySelector('.personality-bench .personality-test-toggle');
        toggle.insertBefore($('personality-progress'), toggle.querySelector('.personality-test-chevron'));
        output.prepend($('personality-report'));
        output.append($('personality-results-actions'));
        $('personality-progress').textContent = '(Starting test)';
        $('personality-batch-error').hidden = true;
        $('personality-batch-error').textContent = '';
        error(''); setBusy(true);
        $('personality-board').querySelector('.book-arrows').replaceChildren();
        invalidateReport();
        renderBatchPlaceholder();
        $('personality-batch-placeholder').classList.add('is-loading');
        clampCard();
        const job = new Worker(new URL('./personalityWorker.js?v=personality-no-wrapped', import.meta.url), { type: 'module' });
        worker = job;
        job.onerror = failure => finish({ type: 'error', message: failure.message || 'Personality worker failed.' });
        job.onmessageerror = () => finish({ type: 'error', message: 'Unreadable personality worker response.' });
        function finish(message) {
            if(worker !== job) return;
            if(message.type === 'done' && data.options.baselineProfile) {
                const comparison = message.result?.comparison;
                let legacy = false;
                const valid = comparison && Number.isInteger(comparison.choices) && comparison.choices >= 0
                    && comparison.choices === message.result.choices
                    && Number.isInteger(comparison.changed) && comparison.changed >= 0 && comparison.changed <= comparison.choices
                    && comparison.profileA && comparison.metrics && personalityRules.every(rule => {
                        const values = comparison.metrics[rule.id];
                        if(Number.isFinite(values?.a) && Number.isFinite(values?.b)) return true;
                        if(Number.isFinite(values?.neutral) && Number.isFinite(values?.personality)) { legacy = true; return true; }
                        return false;
                    });
                if(!valid) message = { type:'error', message:'Invalid A/B results. Refresh the page and run the test again.' };
                else if(legacy) {
                    console.warn('Converting A/B results from an older test worker.');
                    for(const rule of personalityRules) {
                        const values = comparison.metrics[rule.id];
                        if(!Number.isFinite(values.a) || !Number.isFinite(values.b)) {
                            values.a = values.neutral;
                            values.b = values.personality;
                            delete values.neutral;
                            delete values.personality;
                        }
                    }
                }
            }
            worker?.terminate(); worker = null; activeJob = null;
            $('personality-batch-placeholder').hidden = true;
            $('personality-batch-placeholder').classList.remove('is-loading');
            run.hidden = false; setBusy(false);
            rerank();
            if(message.type === 'error') {
                console.error('Personality job failed:', message.message); error(message.message);
                $('personality-batch-error').textContent = message.message;
                $('personality-batch-error').hidden = false;
                $('personality-progress').textContent = '(Test failed)';
            }
            if(message.type === 'stopped') $('personality-progress').textContent = '(Stopped)';
            if(message.type !== 'done') return;
            reportBatch(message.result);
            clampCard();
            $('personality-progress').textContent = '(Test complete)';
            playCompletionSound();
        }
        job.onmessage = ({ data: message }) => {
            if(worker !== job) return;
            if(message.type !== 'progress') return finish(message);
            const stage = message.stage || 'Playing';
            $('personality-progress').textContent = `(${stage} ${message.completed}/${message.total})`;
            if(message.fen && message.lane === 0) board.set({ fen: message.fen, movable: { color: undefined } });
        };
        job.postMessage(data);
    }
    const bench = document.querySelector('.personality-bench');
    const autofitPanel = $('autofit-panel');
    const mobileDocks = matchMedia('(max-width: 480px)');
    let lastOpenedDock = null;
    for(const panel of [autofitPanel, bench]) {
        panel.querySelector('summary').addEventListener('click', () => {
            if(panel.open) return;
            lastOpenedDock = panel;
            if(mobileDocks.matches) (panel === bench ? autofitPanel : bench).open = false;
        });
        panel.addEventListener('toggle', () => {
            if(!panel.open) return;
            if(!lastOpenedDock?.open || !autofitPanel.open || !bench.open) lastOpenedDock = panel;
            if(mobileDocks.matches) (lastOpenedDock === bench ? autofitPanel : bench).open = false;
        });
    }
    mobileDocks.addEventListener('change', () => {
        if(mobileDocks.matches && autofitPanel.open && bench.open)
            (lastOpenedDock === autofitPanel ? bench : autofitPanel).open = false;
    });
    const card = bench.querySelector('.personality-test-card'), resize = bench.querySelector('.personality-test-resize');
    function resizeLimits() {
        const max = Math.max(0, parseFloat(getComputedStyle(card).maxHeight));
        const outerHeight = node => {
            if(!node || !node.getClientRects().length) return 0;
            const style = getComputedStyle(node);
            return node.getBoundingClientRect().height + parseFloat(style.marginTop) + parseFloat(style.marginBottom);
        };
        const shown = card.querySelector('#personality-report:not([hidden]), #personality-batch-placeholder:not([hidden])');
        const table = shown?.querySelector('.personality-batch-table-scroll');
        const actions = shown?.id === 'personality-batch-placeholder'
            ? shown.querySelector('.personality-results-actions') : $('personality-results-actions');
        const min = outerHeight($('personality-batch-form')) + outerHeight(shown?.querySelector('.personality-report-grid'))
            + (table ? parseFloat(getComputedStyle(table).marginTop) + parseFloat(getComputedStyle(table).marginBottom)
                + Math.min(48, table.scrollHeight) : 0)
            + outerHeight(actions) + parseFloat(getComputedStyle(card).paddingBottom);
        return { min:Math.min(Math.ceil(min), max), max };
    }
    function updateResizeAria() {
        if(!bench.open) return;
        const { min, max } = resizeLimits();
        resize.setAttribute('aria-valuemin', String(Math.round(min)));
        resize.setAttribute('aria-valuemax', String(Math.round(max)));
        resize.setAttribute('aria-valuenow', String(Math.round(card.getBoundingClientRect().height)));
    }
    function resizeCard(height, tableHeight) {
        const { min, max } = resizeLimits();
        const next = Math.max(min, Math.min(height, max));
        bench.style.setProperty('--personality-test-card-height', `${next}px`);
        bench.style.setProperty('--personality-table-height', `${Math.max(48, tableHeight)}px`);
        updateResizeAria();
    }
    function clampCard() {
        const height = parseFloat(bench.style.getPropertyValue('--personality-test-card-height'));
        if(!Number.isFinite(height) || !bench.open || matchMedia('(max-width: 480px)').matches) return;
        const { min, max } = resizeLimits();
        bench.style.setProperty('--personality-test-card-height', `${Math.max(min, Math.min(height, max))}px`);
        updateResizeAria();
    }
    bench.addEventListener('toggle', updateResizeAria);
    window.addEventListener('resize', () => { clampCard(); updateResizeAria(); });
    resize.addEventListener('pointerdown', event => {
        if(event.button !== 0) return;
        event.preventDefault();
        resize.setPointerCapture(event.pointerId);
        const startY = event.clientY, startHeight = card.getBoundingClientRect().height;
        const startTable = parseFloat(getComputedStyle(bench).getPropertyValue('--personality-table-height')) || 200;
        const move = event => {
            const delta = startY - event.clientY;
            const { min, max } = resizeLimits();
            const height = Math.max(min, Math.min(startHeight + delta, max));
            resizeCard(height, startTable + height - startHeight);
        };
        const end = () => {
            resize.removeEventListener('pointermove', move);
            resize.removeEventListener('pointerup', end);
            resize.removeEventListener('pointercancel', end);
            resize.removeEventListener('lostpointercapture', end);
        };
        resize.addEventListener('pointermove', move);
        resize.addEventListener('pointerup', end);
        resize.addEventListener('pointercancel', end);
        resize.addEventListener('lostpointercapture', end);
    });
    resize.addEventListener('keydown', event => {
        if(!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const height = card.getBoundingClientRect().height, { min, max } = resizeLimits();
        const target = event.key === 'Home' ? min : event.key === 'End' ? max : height + (event.key === 'ArrowUp' ? 20 : -20);
        const next = Math.max(min, Math.min(target, max));
        const tableHeight = parseFloat(getComputedStyle(bench).getPropertyValue('--personality-table-height')) || 200;
        resizeCard(next, tableHeight + next - height);
    });
    for(const [id, preset] of Object.entries(studioPresets)) $('personality-preset').append(new Option(preset.name, id));
    $('personality-preset').onchange = () => {
        const preset = studioPresets[$('personality-preset').value];
        if(preset) { profile = createStudioPersonality(preset.name, preset.weights); autofit?.syncTolerance(true); save(); renderControls(); }
        else { profile.name = 'Custom'; $('personality-title').value = profile.name; save(); }
    };
    $('personality-title').onchange = () => {
        const previous = profile.name;
        profile.name = $('personality-title').value.trim();
        try {
            encodePersonality(profile);
            if(studioPresets[$('personality-preset').value]?.name !== profile.name) $('personality-preset').value = '';
            save(); error('');
        }
        catch(failure) { profile.name = previous; $('personality-title').value = previous; error(failure.message); }
    };
    $('personality-import').onchange = async () => {
        const file = $('personality-import').files[0]; $('personality-import').value = '';
        if(!file) return;
        controller?.abort(); controller = null; engine?.close(); engine = null;
        setBusy(true);
        try {
            if(file.size > maxPersonalityBytes) throw new Error('Personality is too large.');
            profile = decodePersonality(await file.arrayBuffer()); autofit?.syncTolerance(true); save(); renderControls();
        } catch(failure) { console.error('Personality import failed:', failure); error(failure.message); }
        finally { setBusy(false); }
    };
    for(const id of settingsIds)
        $(id).addEventListener('change', () => {
            saveSettings();
        });
    $('personality-batch-form').onsubmit = event => {
        event.preventDefault();
        prepareCompletionAudio();
        engine?.close(); engine = null;
        runJob({ type: 'batch', profile: structuredClone(profile), options: {
            games: Number($('personality-batch-games').value), depth: currentDepth(),
            lanes: Number($('personality-batch-lanes').value),
            followHabits:$('personality-batch-habits').checked,
            ...(baselineProfile ? { baselineProfile:structuredClone(baselineProfile) } : {})
        } });
    };
    $('personality-ab-save').onclick = () => {
        baselineStats = baselineProfile ? null : summarizeBatch(batch);
        baselineProfile = baselineProfile ? null : structuredClone(batch.profile);
        for(const update of sliderReferences.values()) update();
        invalidateReport(); clampCard();
    };
    $('personality-stop').onclick = () => { controller?.abort(); worker?.postMessage({ type: 'stop' }); };
    $('personality-start').onclick = () => { future = []; chess.reset(); clearAnalysis(); boardUpdate(); };
    $('personality-back').onclick = () => {
        const move = chess.undo(); if(move) future.unshift(move); clearAnalysis(); boardUpdate();
    };
    $('personality-play').onclick = () => {
        if(future.length) chess.move(future.shift());
        else if(candidates.length && analysisFen === chess.fen()) {
            const selected = rankPersonality(profile, chess.fen(), candidates, { history: historyFens() })[0];
            chess.move({ from: selected.code.slice(0, 2), to: selected.code.slice(2, 4), promotion: selected.code[4] });
        } else return;
        clearAnalysis(); boardUpdate();
    };
    $('personality-flip').onclick = () => { board.toggleOrientation(); saveSettings(); rerank(); };
    document.addEventListener('keydown', event => {
        if($('personality-panel').hidden || busy || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey
            || event.target.closest?.('input, textarea, select, [contenteditable="true"], [role="tab"], .personality-batch-table-scroll, .personality-test-resize, dialog')) return;
        if(!['ArrowLeft', 'ArrowRight', 'Home'].includes(event.key)) return;
        event.preventDefault();
        const button = $(event.key === 'ArrowLeft' ? 'personality-back' : event.key === 'Home' ? 'personality-start' : 'personality-play');
        if(!button.disabled) button.click();
    });
    function applyFen() {
        const value = $('personality-fen').value.trim();
        if(value === chess.fen()) { $('personality-fen').removeAttribute('aria-invalid'); $('personality-fen').setCustomValidity(''); return; }
        const check = new Chess();
        if(!check.load(value)) {
            $('personality-fen').setAttribute('aria-invalid', 'true');
            $('personality-fen').setCustomValidity('Invalid FEN. The board is unchanged.');
            return;
        }
        $('personality-fen').removeAttribute('aria-invalid');
        $('personality-fen').setCustomValidity('');
        chess.load(value); future = [];
        error(''); clearAnalysis(); boardUpdate();
    }
    $('personality-fen').addEventListener('input', applyFen);
    $('personality-fen-form').onsubmit = event => {
        event.preventDefault();
        applyFen();
    };
    $('personality-add').onclick = () => $('personality-import').click();
    for(const [id, text] of Object.entries({
        'personality-batch-games':'Play the personality against the same engine without its style. For example, 10 games give each side five games as White. This tests the saved personality without training or changing it.',
        'personality-batch-lanes':'How many test games run at once, up to the number of games. More boards can finish sooner but use more CPU and memory.'
    })) fieldHelp($(id), text, { aboveElement:id.startsWith('personality-batch-') ? $('personality-batch-form').closest('.personality-bench') : null });
    settingHelp($('personality-batch-habits-option'), $('personality-batch-habits'),
        'Samples learned move-quality rates, including mistakes and blunders, based on the game stage and remaining pieces. These are not specific repeated mistakes and can go beyond Max loss. Off still uses the personality style and opening memory. Maia tests skip this sampling.',
        undefined, { aboveElement:$('personality-batch-form').closest('.personality-bench') });
    $('personality-export').onclick = () => { try { download(encodePersonality(profile), 'pbin'); } catch(failure) { error(failure.message); } };
    $('personality-results-json').onclick = () => download(JSON.stringify(batch, null, 2), 'json', 'personality-results');
    $('personality-results-pgn').onclick = () => download(batch.games.map(game => game.pgn).join('\n\n'), 'pgn', 'personality-games');
    autofit = initializeAutofit({
        isBusy:() => busy,
        getTolerance:() => profile.tolerance,
        prepareCompletionAudio,
        playCompletionSound,
        setBusy:value => {
            if(value) { clearTimeout(analysisTimer); controller?.abort(); controller = null; engine?.close(); engine = null; }
            setBusy(value);
        },
        applyProfile:next => { profile = structuredClone(next); save(); renderControls(); rerank(); }
    });
    document.addEventListener('booksmith-personality-restored', () => {
        autofit.cancel();
        controller?.abort(); worker?.terminate(); worker = null;
        controller = null; activeJob = null;
        $('personality-batch-run').hidden = false;
        setBusy(false);
        profile = structuredClone(getProfile() || createStudioPersonality()); autofit.syncTolerance(true); invalidateReport(); renderControls();
    });
    window.addEventListener('pagehide', () => { autofit.cancel(); clearTimeout(analysisTimer); saveSettings(); controller?.abort(); worker?.terminate(); engine?.close(); });
    const observer = new ResizeObserver(() => { board.redrawAll(); fitBookArrows($('personality-board')); });
    observer.observe($('personality-board'));
    const movesObserver = new ResizeObserver(fitPersonalityMoves);
    movesObserver.observe($('personality-moves').parentElement);
    renderControls(); boardUpdate();
    if(restoreWarning) {
        $('personality-restore-warning').textContent = restoreWarning;
        $('personality-restore-warning').hidden = false;
    }
    return { redraw: () => { board.redrawAll(); scheduleAnalysis(); } };
}
