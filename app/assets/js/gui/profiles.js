import { settingsPanelsElem, addNewProfileBtn, profileTabs } from './elementDeclarations.js';
import { setInstanceSelectionStatus } from './instances.js';
import { saveSetting, loopThroughAndUpdateSettingsValues } from './settings.js';
import { guiBroadcastChannel } from '../gui.js';
import { ensureOneDynamicEngineSettingVisible } from './dynamicEngineOptions.js';
import { closeAllExternalEnginesWithId } from '../AcasWebSocketClient.js';
import { updateExternalEngineDropdownState } from './externalEngine.js';

let profileSortingInitialized = false;

function profileTabItems() {
    return [...profileTabs.querySelectorAll('.profile-tab')];
}

async function saveProfileOrder(order) {
    const key = USERSCRIPT_SHARED_VARS.gmConfigKey;
    const config = await USERSCRIPT.getValue(key);
    const previous = Array.isArray(config.profileOrder) ? config.profileOrder : [];
    config.profileOrder = [...new Set([...order, ...previous])];
    await USERSCRIPT.setValue(key, config);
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

    const gmConfigKey = USERSCRIPT_SHARED_VARS.gmConfigKey;

    selectNearestProfileTab(profileTabs, profileName);
    removeProfileTabItem(profileTabs, profileName);

    const config = await USERSCRIPT.getValue(gmConfigKey);
    const profileKey = GET_PROFILE_STORAGE_KEY(profileName);

    if(SETTING_FILTER_OBJ.instanceID) {
        delete config?.[SETTING_FILTER_OBJ.type]?.[SETTING_FILTER_OBJ.instanceID]?.['profiles']?.[profileKey];
    } else {
        delete config?.[SETTING_FILTER_OBJ.type]?.['profiles']?.[profileKey];
    }

    await USERSCRIPT.setValue(gmConfigKey, config);
    window.REFRESH_PIP_DISPLAY?.();

    closeAllExternalEnginesWithId(profileName, 'profileName');
}

function selectNearestProfileTab(tabsElem, profileName) {
    const listContainerElem = tabsElem.querySelector('.tabs-list-container');
    if(!listContainerElem) return;

    const listTabItems = [...listContainerElem.children].filter(x => x?.dataset?.value);
    const formattedName = GET_PROFILE_STORAGE_KEY(profileName);
    const indexOfCurrentTab = listTabItems.findIndex(x => x.dataset.value === formattedName);

    if(indexOfCurrentTab >= 0) {
        const nearestTab = listTabItems[indexOfCurrentTab - 1] || listTabItems[indexOfCurrentTab + 1];

        setTimeout(() => {
            nearestTab?.click();
        }, 100);
    }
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
              removalButton.innerText = '❌';
              removalButton.classList.add('profile-removal-button');
              removalButton.classList.add('no-select');
              removalButton.title = 'Remove profile';

        removalButton.onclick = () => {
            deleteProfile(profileName);
        };

        itemElem.appendChild(removalButton);
    }

    itemElem.onclick = e => {
        inputElem.value = profileName;

        const listItems = [...listContainerElem.querySelectorAll('.tab-item')]
            .filter(x => x?.dataset?.value);

        const selectedClass = 'selected-tab-item';

        listItems.forEach(x => x.classList.remove(selectedClass));
        itemElem.classList.add(selectedClass);

        const transitionTime = (e.isTrusted) ? 600 : null;
        settingPanelTransitionAnimation(transitionTime);

        const didClickOnRemovalBtn = e?.target?.classList?.contains('profile-removal-button');

        if(!didClickOnRemovalBtn) {
            SETTING_FILTER_OBJ.profileID = profileName;
            updateExternalEngineDropdownState();

            saveSetting(inputElem, true); // save the profile setting
            loopThroughAndUpdateSettingsValues(e.isTrusted); // update values since profile changed

            // Use the current selection, even if another tab was clicked during the delay.
            setTimeout(() => ensureOneDynamicEngineSettingVisible(), 250);
        }
    }

    if(addNewProfileBtn) {
        addNewProfileBtn.before(itemElem);
    } else {
        listContainerElem.appendChild(itemElem);
    }

    return itemElem;
}

function removeProfileTabItem(tabsElem, itemValue, newValue) {
    const encodedName = GET_PROFILE_STORAGE_KEY(itemValue);
    const dropdownItem = tabsElem.querySelector(`*[data-value="${encodedName}"]`);
    const dropdownInput = tabsElem.querySelector('input[data-default-value]');

    if(!dropdownInput) {
        dropdownItem?.remove();
        return;
    }

    dropdownInput.value = (newValue || dropdownInput.dataset.defaultValue);

    dropdownItem?.remove();

    dropdownInput.dispatchEvent(new Event('change'));
}

export async function fillProfileTabs() {
    initializeProfileSorting();
    const defaultValue = profileTabs.querySelector('input').dataset.defaultValue || 'default';
    let profileNames = await GET_PROFILE_NAMES();

    if(typeof profileNames !== 'object')
        profileNames = [defaultValue];
    else if(!profileNames.includes(defaultValue))
        profileNames = [defaultValue, ...profileNames];

    setInstanceSelectionStatus(profileNames.length > 1);

    for(const profileName of profileNames) {
        const formattedName = GET_PROFILE_STORAGE_KEY(profileName);

        const nameExists = [...profileTabs.querySelectorAll('.tab-item')].find(
            elem => elem.dataset.value === formattedName
        );

        if(nameExists) {
            addNewProfileBtn.before(nameExists);
            continue;
        }

        const isDefault = profileName?.toLowerCase() === defaultValue?.toLowerCase();
        const itemElem = addProfileTabItem(profileTabs, profileName, isDefault);
        const currentActiveProfileName = await GET_GM_CFG_VALUE('chessEngineProfile', SETTING_FILTER_OBJ.instanceID, false);

        if(profileName === currentActiveProfileName) {
            setTimeout(() => {
                itemElem.click();
            }, 100);
        }
    }
}

export function createNewProfile() {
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
            const itemElem = addProfileTabItem(profileTabs, profileName);

            setTimeout(() => {
                itemElem.click();
            }, 100);

            setTimeout(() => {
                guiBroadcastChannel.postMessage({
                    'type': 'newProfileMade',
                    'data' : { 'profileName': profileName }
                });
            }, 1000);

            break;
        }
    }
    
    loopThroughAndUpdateSettingsValues();
}