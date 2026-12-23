import { settingsPanelsElem, addNewProfileBtn, profileTabs } from './elementDeclarations.js';
import { setInstanceSelectionStatus } from './instances.js';
import { saveSetting, loopThroughAndUpdateSettingsValues, queueConfigUpdate } from './settings.js';
import { guiBroadcastChannel } from '../gui.js';
import { ensureOneDynamicEngineSettingVisible } from './dynamicEngineOptions.js';
import { closeAllExternalEnginesWithId } from '../AcasWebSocketClient.js';
import { updateExternalEngineDropdownState } from './externalEngine.js';

let profileSortingInitialized = false;
let profileFillVersion = 0;
const pendingRemovals = new Set();

function profileTabItems() {
    return [...profileTabs.querySelectorAll('.profile-tab')];
}

async function saveProfileOrder(order) {
    await queueConfigUpdate(config => {
        const previous = Array.isArray(config.profileOrder) ? config.profileOrder : [];
        const names = new Set(Object.keys(config.global?.profiles ?? {}));
        config.profileOrder = [...new Set([...order, ...previous])].filter(name => names.has(name));
    });
    window.REFRESH_PIP_DISPLAY?.();
}

function initializeProfileSorting() {
    if(profileSortingInitialized) return;
    profileSortingInitialized = true;

    const list = profileTabs.querySelector('.tabs-list-container');
    let drag = null;
    let animationFrame = null;
    let suppressClickUntil = 0;

    function moveTab() {
        const bounds = list.getBoundingClientRect();
        if(drag.y < bounds.top || drag.y > bounds.bottom) return;

        // Scroll while held near either edge, including on touchscreens.
        const edge = Math.min(40, bounds.width / 4);
        if(drag.x < bounds.left + edge) list.scrollLeft -= 8;
        else if(drag.x > bounds.right - edge) list.scrollLeft += 8;

        const x = Math.max(bounds.left + 1, Math.min(bounds.right - 1, drag.x));
        const target = document.elementFromPoint(x, drag.y)?.closest('.profile-tab');
        if(!target || target === drag.item || target.parentElement !== list) return;

        const rect = target.getBoundingClientRect();
        list.insertBefore(drag.item, x < rect.left + rect.width / 2 ? target : target.nextSibling);
    }

    function animateDrag() {
        if(!drag?.active) return;
        moveTab();
        animationFrame = requestAnimationFrame(animateDrag);
    }

    list.addEventListener('pointerdown', event => {
        const item = event.target.closest('.profile-tab');
        if(drag || !event.isPrimary || event.button !== 0 || !item
            || event.target.closest('.profile-removal-button')) return;
        if(event.pointerType === 'touch' && !event.target.closest('.profile-drag-handle')) return;

        drag = { item, pointerId: event.pointerId, x: event.clientX, y: event.clientY,
            startX: event.clientX, startY: event.clientY, active: false, original: profileTabItems() };
    });

    list.addEventListener('pointermove', event => {
        if(!drag || event.pointerId !== drag.pointerId) return;
        drag.x = event.clientX;
        drag.y = event.clientY;
        if(!drag.active) {
            if(Math.abs(drag.x - drag.startX) < 6 || Math.abs(drag.y - drag.startY) > Math.abs(drag.x - drag.startX)) return;
            drag.active = true;
            // Capture on the stationary list, not a tab that is being reparented.
            list.setPointerCapture(event.pointerId);
            drag.item.classList.add('is-profile-dragging');
            animateDrag();
        }
        event.preventDefault();
    });

    function finishDrag(event) {
        if(!drag || event.pointerId !== drag.pointerId) return;
        if(event.type === 'lostpointercapture' && event.target !== list) return;
        if(drag.active && event.type === 'pointerup') {
            drag.x = event.clientX;
            drag.y = event.clientY;
            moveTab();
        }

        const finished = drag;
        drag = null;
        cancelAnimationFrame(animationFrame);
        finished.item.classList.remove('is-profile-dragging');
        if(list.hasPointerCapture(event.pointerId)) list.releasePointerCapture(event.pointerId);
        if(!finished.active) return;

        suppressClickUntil = performance.now() + 400;
        if(event.type !== 'pointerup') {
            finished.original.forEach(item => list.insertBefore(item, addNewProfileBtn));
            return;
        }

        const items = profileTabItems();
        if(items.every((item, index) => item === finished.original[index])) return;
        saveProfileOrder(items.map(item => item.dataset.value)).catch(error => {
            console.error('Could not save profile order:', error);
            fillProfileTabs().catch(console.error);
        });
    }

    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
    list.addEventListener('lostpointercapture', finishDrag);
    list.addEventListener('click', event => {
        if(performance.now() >= suppressClickUntil) return;
        event.preventDefault();
        event.stopImmediatePropagation();
    }, true);
}

function settingPanelTransitionAnimation(duration = 400) {
    if(!duration) return;
    if(!settingsPanelsElem) return;

    settingsPanelsElem.style.transition = 'none';
    settingsPanelsElem.style.filter = 'brightness(2)';
    settingsPanelsElem.style.opacity = '0.95';

    requestAnimationFrame(() => {
        settingsPanelsElem.style.transition = `filter ${duration}ms ease-out, opacity ${duration}ms ease-out`;
        settingsPanelsElem.style.filter = 'brightness(1)';
        settingsPanelsElem.style.opacity = '1';
    });

    setTimeout(() => {
        settingsPanelsElem.style.filter = '';
    }, duration);
}

async function deleteProfile(profileName) {
    const warningText = `(${GET_HUMAN_READABLE_PROFILE_NAME(profileName)?.toUpperCase()}) `
        + (TRANS_OBJ?.profileRemovalWarning ?? 'Are you sure you want to remove this profile?\n\nThis action cannot be reversed.');

    if(!confirm(warningText)) return;

    const filter = { ...SETTING_FILTER_OBJ };
    const profileKey = GET_PROFILE_STORAGE_KEY(profileName);
    if(pendingRemovals.has(profileKey)) return;
    pendingRemovals.add(profileKey);
    const selected = GET_PROFILE_STORAGE_KEY(filter.profileID) === profileKey;
    const items = profileTabItems();
    const index = items.findIndex(item => item.dataset.value === profileKey);
    const nearest = items[index - 1] ?? items[index + 1];
    let fallback = nearest?.dataset.value ?? 'default';

    try {
        await queueConfigUpdate(config => {
            const scope = filter.instanceID ? config?.[filter.type]?.[filter.instanceID] : config?.[filter.type];
            delete scope?.profiles?.[profileKey];
            if(!config.global?.profiles?.[fallback] && !config.instance?.[filter.instanceID]?.profiles?.[fallback])
                fallback = 'default';
            if(scope?.chessEngineProfile === profileKey) scope.chessEngineProfile = fallback;
            if(!filter.instanceID) {
                for(const instance of Object.values(config.instance ?? {})) {
                    if(instance.chessEngineProfile === profileKey && !instance.profiles?.[profileKey])
                        instance.chessEngineProfile = fallback;
                }
            }
            if(!filter.instanceID && Array.isArray(config.profileOrder))
                config.profileOrder = config.profileOrder.filter(name => name !== profileKey);
        });
    } finally {
        pendingRemovals.delete(profileKey);
    }
    if(filter.type === SETTING_FILTER_OBJ.type && filter.instanceID === SETTING_FILTER_OBJ.instanceID) {
        profileTabItems().find(item => item.dataset.value === profileKey)?.remove();
        if(selected && GET_PROFILE_STORAGE_KEY(SETTING_FILTER_OBJ.profileID) === profileKey)
            SETTING_FILTER_OBJ.profileID = fallback;
        await fillProfileTabs();
    }
    guiBroadcastChannel.postMessage({ type: 'profilesChanged', data: { profileName, instanceID: filter.instanceID } });
    window.REFRESH_PIP_DISPLAY?.();
    await closeAllExternalEnginesWithId(GET_HUMAN_READABLE_PROFILE_NAME(profileName), 'profileName');
}

export function setProfileBubbleStatus(status, profileName, title = status) {
    if(!profileName) {
        console.error('Tried to set profile bubble status without proper profile name:', profileName);
        return;
    }

    const bubble = document.querySelector(`.profile-status-bubble[data-value="${GET_PROFILE_STORAGE_KEY(profileName)}"]`);

    if(!bubble || typeof status !== 'string') return;

    [...bubble.classList].forEach(c => {
        if(c.includes('pbs-')) bubble.classList.remove(c);
    });

    if(status !== 'disabled') bubble.parentElement.style.opacity = '1';
    else if(status === 'disabled') bubble.parentElement.style.opacity = '0.5';

    bubble.classList.add(`pbs-${status}`);
    bubble.parentElement.title = 'Engine status: ' + title;
}

function addProfileTabItem(tabsElem, profileName, isDefault) {
    const encodedProfileName = GET_PROFILE_STORAGE_KEY(profileName);
    const listContainerElem = tabsElem.querySelector('.tabs-list-container');
    const inputElem = tabsElem.querySelector('input');

    const statusBubble = document.createElement('div');
          statusBubble.classList.add('profile-status-bubble')
          statusBubble.dataset.value = encodedProfileName;

    const itemElem = document.createElement('div');
          itemElem.classList.add('tab-item');
          itemElem.classList.add('profile-tab');
          itemElem.classList.add('no-select');
          itemElem.dataset.value = encodedProfileName;
        
    const textElem = document.createElement('p');
          textElem.innerText = GET_HUMAN_READABLE_PROFILE_NAME(profileName);

    const dragHandle = document.createElement('span');
          dragHandle.classList.add('profile-drag-handle');
          dragHandle.title = 'Drag to reorder profile';

    itemElem.appendChild(statusBubble);
    itemElem.appendChild(textElem);
    itemElem.appendChild(dragHandle);

    if(!isDefault) {
        const removalButton = document.createElement('div');
        removalButton.classList.add('profile-removal-button', 'no-select');
        removalButton.title = 'Remove profile';
        removalButton.innerHTML = `
            <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                <path d="M3.5 3.5l9 9m0-9-9 9" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
            </svg>`;

        removalButton.onclick = event => {
            event.stopPropagation();
            deleteProfile(profileName).catch(error => console.error('Could not remove profile:', error));
        };

        itemElem.appendChild(removalButton);
    }

    itemElem.onclick = e => selectProfile(e).catch(error => {
        console.error('Could not select profile:', error);
        fillProfileTabs().catch(console.error);
    });

    async function selectProfile(e) {
        if(e.target?.closest('.profile-removal-button')) return;
        inputElem.value = profileName;

        const listItems = [...listContainerElem.querySelectorAll('.tab-item')]
            .filter(x => x?.dataset?.value);

        const selectedClass = 'selected-tab-item';

        listItems.forEach(x => x.classList.remove(selectedClass));
        itemElem.classList.add(selectedClass);

        const transitionTime = (e.isTrusted) ? 600 : null;
        settingPanelTransitionAnimation(transitionTime);

        SETTING_FILTER_OBJ.profileID = profileName;
        const filter = { ...SETTING_FILTER_OBJ };
        updateExternalEngineDropdownState();

        if(await saveSetting(inputElem, e.isTrusted, filter) === false) {
            await fillProfileTabs();
            return;
        }
        if(Object.keys(filter).some(key => filter[key] !== SETTING_FILTER_OBJ[key])) return;
        await loopThroughAndUpdateSettingsValues(e.isTrusted);

        // Use the current selection, even if another tab was clicked during the delay.
        setTimeout(() => ensureOneDynamicEngineSettingVisible(), 250);
    }

    if(addNewProfileBtn) {
        addNewProfileBtn.before(itemElem);
    } else {
        listContainerElem.appendChild(itemElem);
    }

    return itemElem;
}

export async function fillProfileTabs() {
    const version = ++profileFillVersion;
    const filter = { ...SETTING_FILTER_OBJ };
    initializeProfileSorting();
    const defaultValue = profileTabs.querySelector('input').dataset.defaultValue || 'default';
    let profileNames = await GET_PROFILE_NAMES();

    if(typeof profileNames !== 'object')
        profileNames = [defaultValue];
    else if(!profileNames.includes(defaultValue))
        profileNames = [defaultValue, ...profileNames];

    let selectedItem;
    const currentActiveProfileName = await GET_GM_CFG_VALUE('chessEngineProfile', SETTING_FILTER_OBJ.instanceID, false);
    if(version !== profileFillVersion || Object.keys(filter).some(key => filter[key] !== SETTING_FILTER_OBJ[key])) return;
    setInstanceSelectionStatus(profileNames.length > 1);
    const selectedName = profileNames.includes(GET_PROFILE_STORAGE_KEY(filter.profileID)) ? GET_PROFILE_STORAGE_KEY(filter.profileID)
        : profileNames.includes(currentActiveProfileName) ? currentActiveProfileName : defaultValue;
    profileTabItems().filter(item => !profileNames.includes(item.dataset.value)).forEach(item => item.remove());

    for(const profileName of profileNames) {
        const formattedName = GET_PROFILE_STORAGE_KEY(profileName);

        const nameExists = [...profileTabs.querySelectorAll('.tab-item')].find(
            elem => elem.dataset.value === formattedName
        );

        if(nameExists) {
            addNewProfileBtn.before(nameExists);
            if(formattedName === selectedName) selectedItem = nameExists;
            continue;
        }

        const isDefault = profileName?.toLowerCase() === defaultValue?.toLowerCase();
        const itemElem = addProfileTabItem(profileTabs, profileName, isDefault);
        if(formattedName === selectedName) selectedItem = itemElem;
    }

    if(selectedItem) {
        SETTING_FILTER_OBJ.profileID = selectedItem.dataset.value;
        profileTabs.querySelector('input').value = selectedItem.dataset.value;
        profileTabItems().forEach(item => item.classList.toggle('selected-tab-item', item === selectedItem));
        updateExternalEngineDropdownState();
        await loopThroughAndUpdateSettingsValues();
    }
}

export async function createNewProfile() {
    while(true) {
        const msg = TRANS_OBJ?.profileNamePrompt ?? 'Enter the profile name:';
        const userInput = prompt(`${msg} `);
        const trimmedUserInput = userInput?.trim();

        if(!userInput || trimmedUserInput.length === 0) break;

        const profileName = GET_PROFILE_STORAGE_KEY(trimmedUserInput);

        const formattedName = GET_PROFILE_STORAGE_KEY(profileName);
        const nameExists = [...profileTabs.querySelectorAll('.tab-item')]
            .find(elem => elem.dataset.value === formattedName);

        if(nameExists) {
            const msg = TRANS_OBJ?.profileNameExists ?? 'That name already exists!';
            alert(msg);
        }

        if(profileName.length > 0 && !nameExists) {
            const filter = { ...SETTING_FILTER_OBJ };
            await queueConfigUpdate(config => {
                if(config.global?.profiles?.[profileName] || config.instance?.[filter.instanceID]?.profiles?.[profileName])
                    throw new Error('That profile already exists');
                const path = filter.instanceID ? [filter.type, filter.instanceID] : [filter.type];
                INIT_NESTED_OBJECT(config, [...path, 'profiles']);
                const scope = path.reduce((object, key) => object[key], config);
                scope.profiles[profileName] = {};
                scope.chessEngineProfile = profileName;
            });
            if(filter.type === SETTING_FILTER_OBJ.type && filter.instanceID === SETTING_FILTER_OBJ.instanceID) {
                SETTING_FILTER_OBJ.profileID = profileName;
                await fillProfileTabs();
            }
            guiBroadcastChannel.postMessage({
                type: 'newProfileMade', data: { profileName: GET_HUMAN_READABLE_PROFILE_NAME(profileName), instanceID: filter.instanceID }
            });
            guiBroadcastChannel.postMessage({ type: 'profilesChanged', data: { instanceID: filter.instanceID } });

            break;
        }
    }
    
}