import { saveSetting, removeSetting } from './settings.js';
import { runSettingChangeObserver } from './settingChangeObserver.js';
import { doesDropdownItemExist } from './domDropdown.js';
import { initializeRangeInput } from './rangeInputs.js';
import { normalizeLc0Engine } from '../instance/lc0Engines.js';
import { applyScreenOnlySettingAvailability } from './screenOnlyMode.js';

export function setInputValue(elem, val, min, max) {
    if(elem.dataset.key === 'chessEngine') val = normalizeLc0Engine(val);
    const isCheckbox = elem.type === 'checkbox';

    // Migrate the display of legacy boolean values accidentally saved for UCI
    // strings without changing genuine checkbox settings or persisting defaults.
    if(elem.dataset.uciOptionType === 'string' && typeof val === 'boolean')
        val = elem.dataset.defaultValue;

    if(isCheckbox) {
        elem.checked = VAR_TO_CORRECT_TYPE(val);
    } else {
        const key = elem?.dataset?.key;
        const parentElem = elem?.parentElement;
        const isDropdown = key && parentElem && parentElem.classList.contains('dropdown-input-container');

        if(isDropdown) { // highlight dropdown selected item
            const selectedItemKey = 'selected-list-item';
            const dropdownElems = [...parentElem?.querySelectorAll('.dropdown-item')];

            dropdownElems.forEach(elem => {
                if(elem.dataset.value === val)
                    elem.classList.add(selectedItemKey);
                else
                    elem.classList.remove(selectedItemKey);
            });
        } else if(min != null && max != null) {
            const clamped = Math.max(min, Math.min(max, val));

            val = Number.isNaN(clamped) ? min : clamped;
        }

        const preserveText = elem.dataset.uciOptionType === 'string' || elem.dataset.dynamicValueType === 'text';
        elem.value = preserveText ? String(val ?? '') : VAR_TO_CORRECT_TYPE(val);
    }

    // Notify descriptions/highlights after both text and checkbox updates.
    // This is not a change event: loading a value must not save it again.
    elem.dispatchEvent(new Event('acas-value-set'));
}

export function getInputValue(elem) {
    let value = elem.value;
    if(elem.dataset.key === 'chessEngine') value = normalizeLc0Engine(value);

    if(elem.type === 'checkbox') {
        value = elem.checked;
    } else if(elem.getAttribute('additional-type') === 'dropdown') {
        value = doesDropdownItemExist(elem, value) ? value : elem.dataset.defaultValue;
    }

    return (value !== undefined && value !== null) ? value : elem.dataset.defaultValue;
}

export function activateInputDefaultValue(elem) {
    setInputValue(elem, elem.dataset.defaultValue);
}

export function initializeSettingInputElem(elem, skipDefaultValueSet) {
    if(!elem) return;

    if(elem.type === 'range') initializeRangeInput(elem);

    const defaultVal = VAR_TO_CORRECT_TYPE(elem.dataset.defaultValue);
    // Native sliders enforce their own min/max/step; these are legacy text bounds.
    const isRange = elem.type !== 'range' && (elem.dataset?.between || elem.dataset?.spin);

    let [min, max] = [null, null];

    if(defaultVal && !skipDefaultValueSet) {
        activateInputDefaultValue(elem);
        
        if(!elem.placeholder)
            elem.placeholder = elem.dataset.defaultValue;
    }

    if(isRange) {
        if(elem.dataset?.between) {
            [min, max] = PARSE_MINMAX_FROM_STR(elem.dataset.between);

            // A decimal step like 0.05 needs room for "0.05" even when min and max are whole numbers.
            const step = String(elem.step || '').split('.')[1]?.length || 0;
            const digits = Math.max(String(Math.trunc(min)).length, String(Math.trunc(max)).length);

            elem.style.width = `${Math.max(String(min).length, String(max).length, step ? digits + 1 + step : 0)}ch`;
        } else {
            elem.style.width = `${(String(defaultVal).length + 0.45) * 25}px`;
        }
    }
    if(isRange || elem.type === 'number' || elem.dataset.dynamicValueType === 'number') {
        const lowest = min ?? (elem.min !== '' && elem.min !== undefined ? Number(elem.min) : elem.dataset.spin ? -Infinity : 0);
        const decimal = elem.step === 'any' || elem.dataset.uciOptionType === 'string' || Number(elem.step) % 1 !== 0
            || typeof defaultVal === 'number' && defaultVal % 1 !== 0
            || [min, max].some(value => value !== null && value % 1 !== 0);
        // Mobile digit keypads have no minus key, so signed values keep the regular keyboard.
        if(lowest < 0) elem.removeAttribute('inputmode');
        else elem.inputMode = decimal ? 'decimal' : 'numeric';
    }

    elem.oninput = e => runSettingChangeObserver(e.target);

    elem.onchange = e => {
        if(isRange && elem.dataset?.between) {
            const clamped = Math.max(min, Math.min(max, e.target.value));

            e.target.value = Number.isNaN(clamped) ? min : clamped;
        }

        if(!(e.target.value || e.target.checked || e.target.value === '')) {
            removeSetting(elem).catch(error => console.error('Could not remove setting:', error));
            return;
        }

        saveSetting(elem, true).catch(error => console.error('Could not save setting:', error));

        if(!window.ACAS_SCREENSHARE_ONLY && (
            e?.target?.dataset?.key === 'displayMovesOnExternalSite' ||
            e?.target?.dataset?.key === 'renderOnExternalSite' ||
            e?.target?.dataset?.key === 'movesOnDemand' ||
            e?.target?.dataset?.key === 'isUserscriptGhost' ||
            e?.target?.dataset?.key === 'ghostScreenOverlay'
        )) {
            const msg = TRANS_OBJ?.refreshSiteNotification ?? 'Refresh the external site to see changes!';

            toast.create('message', '👀', msg, 3000);
        }

        runSettingChangeObserver(e.target, 50);
    }
}

export function initializeInputElems() {
    document.querySelectorAll('input[type="range"]').forEach(initializeRangeInput);
    [...document.querySelectorAll('input[data-key], textarea[data-key]')]
        .forEach(elem => initializeSettingInputElem(elem));
    document.querySelectorAll('input[data-key]').forEach(applyScreenOnlySettingAvailability);
}