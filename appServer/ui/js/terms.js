(() => {
    const dialog = document.getElementById('server-terms');
    const language = document.getElementById('server-terms-language');
    const settingsLanguage = document.getElementById('server-language');
    const checkbox = document.getElementById('server-terms-checkbox');
    const continueButton = document.getElementById('server-terms-continue');
    const declineButton = document.getElementById('server-terms-decline');
    const errorMessage = document.getElementById('server-terms-error');

    for(const option of settingsLanguage.options) language.append(option.cloneNode(true));
    language.value = settingsLanguage.value;
    language.addEventListener('change', () => window.serverI18n.setLanguage(language.value));
    document.addEventListener('server-language-changed', () => { language.value = settingsLanguage.value; });
    checkbox.addEventListener('change', () => { continueButton.disabled = !checkbox.checked; });

    function reportError(key, error) {
        console.error(window.serverI18n.text(key), error);
        errorMessage.dataset.i18n = key;
        errorMessage.textContent = window.serverI18n.text(key);
        errorMessage.hidden = false;
    }

    async function decline() {
        try { await window.electronAPI.declineTerms(); }
        catch(error) { reportError('termsActionError', error); }
    }
    declineButton.addEventListener('click', decline);
    dialog.addEventListener('cancel', event => { event.preventDefault(); void decline(); });
    document.getElementById('server-terms-link').addEventListener('click', event => {
        event.preventDefault();
        window.electronAPI.openExternal(event.currentTarget.href)
            .catch(error => reportError('termsActionError', error));
    });
    continueButton.addEventListener('click', async () => {
        if(!checkbox.checked) return;
        continueButton.disabled = true;
        declineButton.disabled = true;
        checkbox.disabled = true;
        try {
            await window.electronAPI.acceptTerms();
            dialog.close();
        } catch(error) {
            reportError('termsSaveError', error);
            checkbox.disabled = false;
            declineButton.disabled = false;
            continueButton.disabled = !checkbox.checked;
        }
    });

    window.termsReady = (async () => {
        dialog.showModal();
        try {
            if(await window.electronAPI.getTermsAccepted()) dialog.close();
        } catch(error) {
            reportError('termsLoadError', error);
        }
        await window.serverI18n.ready;
    })();
})();
