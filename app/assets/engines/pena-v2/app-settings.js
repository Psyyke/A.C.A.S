import { initializePenaPersonalization } from './personalization.js';
import { isMobileDevice } from './platform.js';

export function initializePenaSettings({ nav = navigator } = {}) {
    const panel = document.getElementById('pena-floaty');
    if(!panel) return;
    const mobile = isMobileDevice(nav);
    const setting = document.querySelector('[data-key="penaEnabled"]');
    if(mobile) {
        if(setting) {
            setting.disabled = false;
            const row = setting.closest('.custom-input');
            if(row) {
                row.hidden = false;
                delete row.dataset.penaMobileHidden;
                row.dataset.penaLiteMobile = 'true';
            }
        }
        panel.dataset.penaLiteMode = 'true';
    } else {
        delete panel.dataset.penaLiteMode;
    }
    initializePenaPersonalization(panel, { mobile });
}
