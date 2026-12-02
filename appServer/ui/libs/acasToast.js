const activeToasts = new Map();

// A modal dialog makes everything outside it inert, so toasts move inside it while it's open.
// The container is a popover, which keeps it in the top layer instead of inside the dialog's box.
function raiseToastContainer(container = document.querySelector('#acas-toast-container')) {
    if(!container) return;
    const modals = document.querySelectorAll('dialog:modal');
    const host = modals[modals.length - 1] || document.body;
    if(container.parentElement !== host) {
        if(container.matches(':popover-open')) container.hidePopover();
        host.appendChild(container);
    }
    container.popover = 'manual';
    if(!container.matches(':popover-open')) container.showPopover();
}

const STACK_PEEK = 7, STACK_GAP = 6, STACK_VISIBLE = 3;
const STACK_PERSPECTIVE = 600, STACK_DEPTH = 28, STACK_TILT = 14;

// Newest toast sits on top with older ones peeking out beneath it. Hovering fans them out.
function layoutToasts(container) {
    const toasts = [...container.children].filter(elem => elem.classList.contains('acas-toast') && !elem.classList.contains('leaving'));
    const newestHeight = toasts[0]?.offsetHeight || 0, newestWidth = toasts[0]?.offsetWidth || 0;
    let expandedY = 0;
    const tilt = STACK_TILT * Math.PI / 180;
    // The progress strip under the newest card is see-through, so peeks are measured from its visible box.
    const newestCardHeight = toasts[0]?.querySelector('.acas-toast-top-container')?.offsetHeight || newestHeight;
    container.style.setProperty('--stack-perspective', `${STACK_PERSPECTIVE}px`);
    toasts.forEach((elem, index) => {
        const height = elem.offsetHeight;
        const depth = Math.min(index, STACK_VISIBLE);
        // Older cards take the newest card's size, sink back and tilt away. The offset is solved through
        // the perspective projection so each bottom edge peeks out exactly STACK_PEEK px below the last.
        const z = depth ? -depth * STACK_DEPTH - newestHeight * Math.sin(tilt) : 0;
        const bottom = newestCardHeight + depth * STACK_PEEK;
        const y = depth ? bottom * (STACK_PERSPECTIVE - z) / STACK_PERSPECTIVE - newestHeight * Math.cos(tilt) : 0;
        elem.style.setProperty('--stack-y', `${y}px`);
        elem.style.setProperty('--stack-z', `${-depth * STACK_DEPTH}px`);
        elem.style.setProperty('--stack-scale', depth ? `${newestWidth / elem.offsetWidth} ${newestHeight / height}` : '1');
        elem.style.setProperty('--stack-depth', depth);
        elem.style.setProperty('--stack-expanded-y', `${expandedY}px`);
        elem.style.zIndex = toasts.length - index;
        elem.classList.toggle('stacked', index > 0);
        elem.classList.toggle('buried', index >= STACK_VISIBLE);
        expandedY += height + STACK_GAP;
    });
    container.classList.toggle('has-stack', toasts.length > 1);
}
const toastResizeObserver = new ResizeObserver(entries => {
    const container = entries[0]?.target.parentElement;
    if(container) layoutToasts(container);
});
new MutationObserver(records => {
    if(records.some(record => record.target.tagName === 'DIALOG')) raiseToastContainer();
}).observe(document.documentElement, { attributes: true, attributeFilter: ['open'], subtree: true });

const toast = {
    'create': (type, icon, content, duration) => {
        const intervalRate = 100;
        const toastTotalDuration = duration;
        let toastContainer = document.querySelector('#acas-toast-container');
        let fadeTime = 500;
        let elapsedTime = 0;
        let isFading = false;
        let loadingSpinnerInterval;

        // Identical toasts merge into one with a counter instead of stacking up.
        const toastKey = type === 'instance' ? null : JSON.stringify([type, icon, content]);
        const existing = toastKey && activeToasts.get(toastKey);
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
            -webkit-animation: fadein ${fadeTime / 1000}s;
            animation: fadein ${fadeTime / 1000}s;
        `;

        function removeToast() {
            const parent = toastElem.parentElement;
            toastResizeObserver.unobserve(toastElem);
            toastElem.remove();
            if(parent) layoutToasts(parent);
        }

        function triggerFadeOut() {
            if(isFading) return;
            isFading = true;
            toastElem.classList.add('leaving');
            // Remaining toasts get renumbered, so a leaving card must sit outside that range or it can cover the front one.
            toastElem.style.zIndex = toastElem.classList.contains('stacked') ? 0 : 9999;
            toastElem.style.animation = `fadeout ${fadeTime / 1000}s forwards`;
            if(toastElem.parentElement) layoutToasts(toastElem.parentElement);
            setTimeout(removeToast, fadeTime);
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
        closeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
        closeBtn.onclick = removeToast;

        const iconElem = document.createElement('div');
        iconElem.classList.add('acas-toast-icon');
        const emojiRegex = /\p{Emoji}/u;

        if(emojiRegex.test(icon)) {
            iconElem.innerText = icon;
        } else {
            iconElem.classList.add(icon);
        }

        const contentElem = document.createElement('div');
        contentElem.classList.add('acas-toast-content');
        contentElem.innerText = content;

        toastElem.appendChild(toastTopContainer);
        toastElem.appendChild(toastBottomContainer);

        toastTopContainer.appendChild(closeBtn);
        toastTopContainer.appendChild(iconElem);
        toastTopContainer.appendChild(contentElem);

        toastBottomContainer.appendChild(progressBarElem);

        toastContainer.prepend(toastElem);
        raiseToastContainer(toastContainer);
        toastResizeObserver.observe(toastElem);
        layoutToasts(toastContainer);

        if(toastKey) {
            let count = 1;
            let countElem;
            activeToasts.set(toastKey, {
                elem: toastElem,
                close: triggerFadeOut,
                isFading: () => isFading,
                bump: () => {
                    count++;
                    if(!countElem) {
                        countElem = document.createElement('div');
                        countElem.classList.add('acas-toast-count');
                        toastTopContainer.appendChild(countElem);
                    }
                    countElem.innerText = `×${count}`;
                    elapsedTime = 0;
                    progressBarElem.style.width = '0%';
                    const parent = toastElem.parentElement;
                    if(parent && parent.firstElementChild !== toastElem) {
                        parent.prepend(toastElem);
                        layoutToasts(parent);
                    }
                }
            });
        }

        const customTimeout = setInterval(() => {
            if(!document.body.contains(toastElem)) {
                clearInterval(customTimeout);
                clearInterval(loadingSpinnerInterval);
                if(toastKey && activeToasts.get(toastKey)?.elem === toastElem) activeToasts.delete(toastKey);
                return;
            }

            // Hovering the stack pauses every toast in it.
            if(toastElem.parentElement?.matches(':hover')) return;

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
            const spinner = ['🕛','🕐','🕑','🕒','🕓','🕔','🕕','🕖','🕗','🕘','🕙','🕚'];
            let spinnerIndex = 0;
            loadingSpinnerInterval = setInterval(() => {
                if(!document.body.contains(toastElem)) {
                    clearInterval(loadingSpinnerInterval);
                    return;
                }
                iconElem.innerText = spinner[spinnerIndex];
                spinnerIndex = (spinnerIndex + 1) % spinner.length;
            }, 200);
        }

        return {
            'close': triggerFadeOut,
            'isOpen': () => !isFading && document.body.contains(toastElem),
            'setContent': text => { contentElem.innerText = text; },
            'resetTimer': () => { elapsedTime = 0; progressBarElem.style.width = '0%'; }
        };
    },
    'success': (content, duration) => toast.create('success', '👍', content, duration),
    'message': (content, duration) => toast.create('message', '🗿', content, duration),
    'warning': (content, duration) => toast.create('warning', '😐', content, duration),
    'error': (content, duration) => toast.create('error', '💀', content, duration),
    'instance': (content, duration) => toast.create('instance', '🕛', content, duration)
};