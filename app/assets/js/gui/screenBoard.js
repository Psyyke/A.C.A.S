import { screenBoardBtn, screenBoardStatusElem } from './elementDeclarations.js';
import { isScreenBoardSupported, startScreenBoard, stopScreenBoard } from '../screenBoard/index.js';
import { screenBoardText } from '../screenBoard/translations.js';
import { screenOnlyText } from './screenOnlyMode.js';

let offerCapture;

export function offerScreenBoard() {
    offerCapture?.();
}

function translateScreenBoard() {
    const direction = typeof FULL_TRANS_OBJ === 'undefined' ? 'auto' : FULL_TRANS_OBJ?.textDirection ?? 'auto';
    const text = (element, key) => {
        if(!element) return;
        element.textContent = screenBoardText(key);
        element.dir = direction;
    };
    text(screenBoardBtn, 'name');
    if(screenBoardBtn) screenBoardBtn.title = screenBoardText('title');
    text(screenBoardStatusElem?.querySelector('[data-screen-board-active]'), 'active');
    text(screenBoardStatusElem?.querySelector('.screen-board-stop'), 'stop');
    for(const entry of window.AcasInstances ?? []) {
        if(entry.domain !== 'Screenshare') continue;
        text(entry.instance?.instanceElem?.querySelector('.instance-domain'), 'name');
    }
    for(const item of document.querySelectorAll('.dropdown-item[data-domain="Screenshare"]')) {
        const title = item.querySelector('.dropdown-item-title');
        if(title) {
            const variant = title.textContent.slice(0, title.textContent.lastIndexOf(' ('));
            title.textContent = `${variant} (${screenBoardText('name')})`;
            title.dir = direction;
        }
    }
}

document.addEventListener('acas-translations-updated', translateScreenBoard);

export function initializeScreenBoard() {
    if(!screenBoardBtn || !screenBoardStatusElem) return;
    if(!isScreenBoardSupported()) return;
    translateScreenBoard();

    const stopBtn = screenBoardStatusElem.querySelector('.screen-board-stop');
    const sync = running => {
        screenBoardStatusElem.classList.toggle('hidden', !running);
        screenBoardBtn.disabled = running;
        document.dispatchEvent(new CustomEvent('acas-screen-board-state', { detail: { running: Boolean(running) } }));
    };

    screenBoardBtn.classList.remove('hidden');
    offerCapture = screenBoardBtn.onclick = async () => {
        if(screenBoardBtn.disabled || screenBoardBtn.classList.contains('busy')) return;
        screenBoardBtn.classList.add('busy');
        try {
            await startScreenBoard({
                onChange: sync,
                onActivationRequired: () => toast.message(screenOnlyText('captureGesture'), 5000)
            });
        }
        finally { screenBoardBtn.classList.remove('busy'); }
    };
    stopBtn.onclick = () => stopScreenBoard();
}
