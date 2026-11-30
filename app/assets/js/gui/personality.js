import { saveSetting } from './settings.js';
import { setInputValue } from './domInputs.js';
import { decodePersonality, maxPersonalityBytes } from '../personality/personality.js';
import { parsePersonalitySetting } from '../personality/profile.js';
import { featureText } from '../misc/featureTranslations.js';

const text = (key, fallback) => featureText('personality', key, fallback);
const legacyNotice = profile => text('legacyNotice', profile.legacy.notice);

export function initializePersonalityLoader() {
    const valueInput = document.querySelector('input[data-key="personality"]');
    const fileInput = document.getElementById('personality-file');
    const name = document.getElementById('personality-name');
    const remove = document.getElementById('personality-remove');
    if(!valueInput || !fileInput || !name || !remove) return;
    let busy = false;
    function update() {
        try {
            const profile = parsePersonalitySetting(valueInput.value);
            name.textContent = profile?.name || text('choose', 'Load personality');
            name.title = profile?.legacy?.notice ? legacyNotice(profile) : text('choose', 'Load personality');
            name.classList.toggle('is-empty', !profile);
            remove.disabled = busy || !profile;
        } catch(error) {
            console.error('Invalid personality setting:', error);
            name.textContent = text('invalid', 'Invalid personality');
            name.classList.remove('is-empty');
            remove.disabled = busy;
        }
        name.disabled = fileInput.disabled = busy;
        remove.title = remove.ariaLabel = text('remove', 'Remove personality');
        document.querySelectorAll('[data-personality-text]').forEach(element => {
            element.dataset.personalityFallback ??= element.textContent;
            element.textContent = text(element.dataset.personalityText, element.dataset.personalityFallback);
        });
    }
    async function save(value, owner) {
        const input = valueInput.cloneNode();
        input.value = value;
        await saveSetting(input, true, owner);
        if(Object.keys(owner).every(key => owner[key] === SETTING_FILTER_OBJ[key])) setInputValue(valueInput, value);
    }
    valueInput.addEventListener('acas-value-set', update);
    document.addEventListener('acas-translations-updated', update);
    name.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
        const file = fileInput.files?.[0], owner = { ...SETTING_FILTER_OBJ };
        fileInput.value = '';
        if(!file) return;
        busy = true;
        update();
        try {
            if(file.size > maxPersonalityBytes) throw new Error('Personality is too large.');
            const profile = decodePersonality(await file.arrayBuffer());
            await save(JSON.stringify(profile), owner);
            if(profile.legacy?.notice) toast.warning(legacyNotice(profile), 8000);
        } catch(error) {
            console.error('Could not load personality:', error);
            toast.error(`${text('loadFailed', 'Could not load personality.')} ${error.message}`, 8000);
        } finally { busy = false; update(); }
    });
    remove.addEventListener('click', async () => {
        const owner = { ...SETTING_FILTER_OBJ };
        busy = true;
        update();
        try { await save('', owner); }
        catch(error) {
            console.error('Could not remove personality:', error);
            toast.error(text('removeFailed', 'Could not remove personality.'), 5000);
        } finally { busy = false; update(); }
    });
    update();
}
