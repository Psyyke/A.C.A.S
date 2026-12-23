const activeToasts = new Map();

const TOAST_ICON_BASE = (() => {
    try {
        if(document.currentScript?.src) {
            return new URL('../../images/icons/', document.currentScript.src).href;
        }
    } catch {}
    return 'assets/images/icons/';
})();

const TOAST_EMOJI_ICONS = {
    '👍': 'thumbs-up.svg',
    '🗿': 'moai.svg',
    '😐': 'neutral-face.svg',
    '💀': 'skull.svg',
    '👀': 'eyes.svg',
    '📚': 'books.svg',
};

function makeClockSvg(angleDeg = 0) {
    return `<svg class="app-emoji-icon app-toast-clock" viewBox="0 0 32 32" aria-hidden="true">`
        + `<circle cx="16" cy="16" r="12.5" fill="#f8fafc" stroke="#64748b" stroke-width="2.2"/>`
        + `<circle cx="16" cy="16" r="10" fill="#ffffff"/>`
        + `<path d="M16 7.5v1.6M16 22.9v1.6M7.5 16h1.6M22.9 16h1.6" stroke="#94a3b8" stroke-width="1.4" stroke-linecap="round"/>`
        + `<line x1="16" y1="16" x2="16" y2="9.2" stroke="#1e293b" stroke-width="2.2" stroke-linecap="round" transform="rotate(${angleDeg} 16 16)"/>`
        + `<line x1="16" y1="16" x2="16" y2="11.4" stroke="#3b82f6" stroke-width="1.8" stroke-linecap="round" transform="rotate(${angleDeg * 0.25} 16 16)"/>`
        + `<circle cx="16" cy="16" r="1.8" fill="#1e293b"/></svg>`;
}

const toast = {
    'create': (type, icon, content, duration, note, waitingNote) => {
        const intervalRate = 100;
        // "instance" toasts are intentionally persistent; everything else defaults to 5s
        // so a missing duration doesn't leave the toast on screen forever (NaN comparison).
        if(duration === undefined && type !== 'instance') duration = 5000;
        const toastTotalDuration = duration;
        let toastContainer = document.querySelector('#acas-toast-container');
        let fadeTime = 500;
        let elapsedTime = 0;
        let isHovered = false;
        let isFading = false;
        let loadingSpinnerInterval;

        // Identical toasts merge into one with a counter instead of stacking up.
        // Persistent instance toasts only close once every merged instance has released it.
        const isInstanceToast = type === 'instance';
        const toastKey = JSON.stringify([type, icon, content, note, waitingNote]);
        const existing = activeToasts.get(toastKey);
        if(existing && !existing.isFading() && document.body.contains(existing.elem)) {
            existing.bump();
            return { 'close': existing.close };
        }

        if(!toastContainer) {
            toastContainer = document.createElement('div');
            toastContainer.id = 'acas-toast-container';
            document.body.appendChild(toastContainer);
        }

        const toastElem = document.createElement('div');
        toastElem.classList.add('acas-toast');
        toastElem.style = `
            -webkit-animation: fadein ${fadeTime / 1000}s forwards;
            animation: fadein ${fadeTime / 1000}s forwards;
        `;

        function triggerFadeOut() {
            isFading = true;
            toastElem.style.animation = `fadeout ${fadeTime / 1000}s forwards`;
            setTimeout(() => toastElem.remove(), fadeTime);
        }

        const toastTopContainer = document.createElement('div');
        toastTopContainer.classList.add('acas-toast-top-container');

        const toastBottomContainer = document.createElement('div');
        toastBottomContainer.classList.add('acas-toast-bottom-container');

        const progressBarElem = document.createElement('div');
        progressBarElem.classList.add('acas-toast-progress-bar');

        const closeBtn = document.createElement('div');
        closeBtn.classList.add(`acas-toast-${type}`);
        closeBtn.classList.add('acas-toast-close-btn');
        closeBtn.innerHTML = '✕';
        closeBtn.onclick = () => toastElem.remove();

        const iconElem = document.createElement('div');
        iconElem.classList.add('acas-toast-icon');
        const emojiRegex = /\p{Emoji}/u;

        if(type === 'instance') {
            iconElem.innerHTML = makeClockSvg(0);
        } else if(TOAST_EMOJI_ICONS[icon]) {
            const img = document.createElement('img');
            img.className = 'app-emoji-icon';
            img.src = TOAST_ICON_BASE + TOAST_EMOJI_ICONS[icon];
            img.alt = '';
            img.setAttribute('aria-hidden', 'true');
            iconElem.appendChild(img);
        } else if(emojiRegex.test(icon)) {
            iconElem.innerText = icon;
        } else {
            iconElem.classList.add(icon);
        }

        const contentElem = document.createElement('div');
        contentElem.classList.add('acas-toast-content');
        contentElem.innerText = content;

        if(note) {
            const noteElem = document.createElement('small');
            noteElem.style = 'opacity: 0.8;';
            noteElem.innerText = `\n${note}`;
            contentElem.appendChild(noteElem);
        }

        toastElem.appendChild(toastTopContainer);
        toastElem.appendChild(toastBottomContainer);

        toastTopContainer.appendChild(closeBtn);
        toastTopContainer.appendChild(iconElem);
        toastTopContainer.appendChild(contentElem);

        toastBottomContainer.appendChild(progressBarElem);

        toastElem.addEventListener('mouseenter', () => {
            isHovered = true;
        });
        toastElem.addEventListener('mouseleave', () => {
            isHovered = false;
        });

        const customTimeout = setInterval(() => {
            if(!document.body.contains(toastElem)) {
                clearInterval(customTimeout);
                clearInterval(loadingSpinnerInterval);
                if(toastKey && activeToasts.get(toastKey)?.elem === toastElem) activeToasts.delete(toastKey);
                return;
            }

            if(isHovered) return;

            if(toastTotalDuration + fadeTime <= elapsedTime) {
                clearInterval(customTimeout);
                clearInterval(loadingSpinnerInterval);
                triggerFadeOut();
            } else {
                elapsedTime += intervalRate;
                const progressPercent = `${Math.ceil(elapsedTime/toastTotalDuration * 100)}%`;
                progressBarElem.style.width = progressPercent;
            }
        }, intervalRate);

        if(type === 'instance') {
            let spinnerStep = 0;
            let elapsed = 0;
            
            loadingSpinnerInterval = setInterval(() => {
                if(!document.body.contains(toastElem)) {
                    clearInterval(loadingSpinnerInterval);
                    return;
                }
                spinnerStep = (spinnerStep + 1) % 12;
                iconElem.innerHTML = makeClockSvg(spinnerStep * 30);
                elapsed += 200;

                if(elapsed === (200 * 40)) {
                    const sMsg = waitingNote ?? TRANS_OBJ?.dependingOnNetworkSpeed ?? 'Depending on your network speed, it might take a while for the engine to load...';
                    const small = document.createElement('small');
                          small.style = 'opacity: 0.8;';
                          small.innerText = `\n(${sMsg})`;

                    closeBtn.style.backgroundColor = 'rgb(255 149 41)';

                    contentElem.appendChild(small);
                }
            }, 200);
        }

        toastContainer.prepend(toastElem);

        if(toastKey) {
            let count = 1;
            let countElem;
            const showCount = () => {
                if(count < 2) return countElem?.remove(), countElem = null;
                if(!countElem) {
                    countElem = document.createElement('div');
                    countElem.classList.add('acas-toast-count');
                    toastTopContainer.appendChild(countElem);
                }
                countElem.innerText = `×${count}`;
            };
            const release = () => {
                if(--count > 0) return showCount();
                triggerFadeOut();
            };
            const close = isInstanceToast ? release : triggerFadeOut;

            activeToasts.set(toastKey, {
                elem: toastElem,
                close,
                isFading: () => isFading,
                bump: () => {
                    count++;
                    showCount();
                    if(isInstanceToast) return;
                    elapsedTime = 0;
                    progressBarElem.style.width = '0%';
                }
            });

            return { close };
        }

        return { 'close': triggerFadeOut };
    },
    'success': (content, duration) => toast.create('success', '👍', content, duration),
    'message': (content, duration) => toast.create('message', '🗿', content, duration),
    'warning': (content, duration, note) => toast.create('warning', '😐', content, duration, note),
    'error': (content, duration) => toast.create('error', '💀', content, duration),
    'instance': (content, duration, waitingNote) => toast.create('instance', '🕛', content, duration, undefined, waitingNote)
};