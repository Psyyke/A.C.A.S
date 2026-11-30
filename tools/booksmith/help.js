export function settingHelp(heading, input, text, link, { aboveElement = null, maxWidth = 300 } = {}) {
    const help = document.createElement('span');
    help.className = 'maia-field-help';
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'bi bi-info-circle';
    trigger.setAttribute('aria-label', `Help for ${heading.textContent.trim()}`);
    const tip = document.createElement('span');
    tip.id = `${input.id}-help`;
    tip.className = 'maia-field-tip';
    tip.setAttribute('role', link ? 'group' : 'tooltip');
    tip.textContent = text;
    if(link) {
        tip.classList.add('maia-field-tip-with-link');
        tip.setAttribute('aria-label', `${heading.textContent.trim()} information`);
        const anchor = document.createElement('a');
        anchor.href = link.href;
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer';
        anchor.textContent = link.label;
        tip.append(' ', anchor);
    }
    trigger.setAttribute('aria-describedby', tip.id);
    input.setAttribute('aria-describedby', tip.id);
    help.append(trigger, tip);
    heading.append(help);
    let tracking = false;
    const stop = () => {
        window.removeEventListener('scroll', positionTip, true);
        window.removeEventListener('resize', positionTip);
        tracking = false;
    };
    const positionTip = () => {
        if(!help.isConnected) { stop(); return; }
        if(tip.style.visibility === 'hidden') return;
        const rect = trigger.getBoundingClientRect();
        const width = Math.min(maxWidth, innerWidth - 24);
        tip.style.width = `${width}px`;
        const anchor = aboveElement?.getBoundingClientRect();
        const height = tip.offsetHeight;
        const rightFits = anchor && rect.right + 6 + width <= innerWidth - 12;
        const leftFits = anchor && rect.left - 6 - width >= 12;
        const aboveFits = anchor && rect.top - 6 - height >= 12;
        const belowFits = anchor && rect.bottom + 6 + height <= innerHeight - 12;
        let left, top;
        if(rightFits || leftFits) {
            left = rightFits ? rect.right + 6 : rect.left - 6 - width;
            top = Math.max(12, Math.min(rect.top, innerHeight - height - 12));
        } else if(aboveFits || belowFits) {
            left = Math.max(12, Math.min(rect.left, innerWidth - width - 12));
            top = aboveFits ? rect.top - 6 - height : rect.bottom + 6;
        } else if(aboveElement) {
            left = Math.max(12, Math.min(anchor.left, innerWidth - width - 12));
            const tips = [...aboveElement.querySelectorAll('.maia-field-tip')];
            for(const other of tips) other.style.width = `${width}px`;
            const maxHeight = Math.max(height, ...tips.filter(other => other.getClientRects().length).map(other => other.offsetHeight));
            const bottom = Math.min(innerHeight - 12, anchor.top - 6);
            top = bottom >= maxHeight + 12 ? bottom - height : 12;
        } else {
            left = Math.max(12, Math.min(rect.left, innerWidth - width - 12));
            top = Math.max(12, Math.min(rect.bottom + 6, innerHeight - height - 12));
        }
        tip.style.left = `${left}px`;
        tip.style.top = `${top}px`;
        tip.classList.toggle('maia-field-tip-above', top < rect.top);
    };
    const show = () => {
        tip.style.visibility = '';
        positionTip();
        if(!tracking) {
            window.addEventListener('scroll', positionTip, true);
            window.addEventListener('resize', positionTip);
            tracking = true;
        }
    };
    const stopTracking = event => {
        if(help.matches(':hover') || help.contains(event.relatedTarget || document.activeElement)) return;
        stop();
    };
    help.addEventListener('mouseenter', show);
    help.addEventListener('focusin', show);
    help.addEventListener('mouseleave', stopTracking);
    help.addEventListener('focusout', stopTracking);
    trigger.addEventListener('click', show);
    help.addEventListener('keydown', event => {
        if(event.key === 'Escape') {
            tip.style.visibility = 'hidden';
            document.activeElement.blur();
        }
    });
    return { trigger, tip };
}

export function fieldHelp(input, text, options) {
    const field = input.parentElement;
    const label = document.createElement('label');
    label.htmlFor = input.id;
    label.textContent = field.firstChild.textContent.trim();
    const heading = document.createElement('span');
    heading.className = 'maia-field-label';
    heading.append(label);
    const wrapper = document.createElement('div');
    wrapper.className = field.className;
    field.replaceWith(wrapper);
    wrapper.append(heading, input);
    settingHelp(heading, input, text, undefined, options);
}
