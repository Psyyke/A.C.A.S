export function matchingVoices(voices, language) {
    const normalize = value => String(value).toLowerCase().replaceAll('_', '-')
        .replace(/^(tl|iw|in|cmn)(?=-|$)/, code => ({ tl: 'fil', iw: 'he', in: 'id', cmn: 'zh' })[code]);
    const target = normalize(language);
    return voices.filter(voice => normalize(voice.lang).split('-')[0] === target.split('-')[0])
        .sort((a, b) => Number(normalize(b.lang) === target) - Number(normalize(a.lang) === target)
            || Number(b.localService) - Number(a.localService) || a.name.localeCompare(b.name));
}

export function initializeIndependentSpeech(api) {
    const synthesis = window.speechSynthesis;
    const voiceSelect = document.getElementById('ind-speechVoice');
    const status = document.getElementById('engineSpeechStatus');
    const enabled = document.getElementById('ind-speechEnabled');
    const testButton = document.getElementById('engineSpeechTest');
    const announced = new Set();
    let revision = 0, timer, notationPromise, latest = null, lastVoiceWarning = '';
    const sharedCatalog = () => window.serverI18n.getSharedCatalog() ?? {};
    const catalog = () => sharedCatalog().translations ?? {};
    const text = (key, values) => window.serverI18n.text(key, values);
    const language = () => catalog().moveSpeech?.lang || document.documentElement.lang || 'en-US';
    const allVoices = () => synthesis?.getVoices() ?? [];
    const voices = () => matchingVoices(synthesis?.getVoices() ?? [], language());
    const unavailable = selected => text(selected ? 'speechVoiceUnavailable' : 'speechUnavailable',
        { language: language() });

    function cancel() {
        revision++;
        clearTimeout(timer);
        synthesis?.cancel();
    }

    function refresh(event) {
        const selected = event?.detail?.speechVoice ?? voiceSelect.value;
        const available = allVoices();
        voiceSelect.replaceChildren(new Option(text('speechAutomatic'), ''));
        available.forEach(voice => voiceSelect.add(new Option(`${voice.name} (${voice.lang || 'und'})`, voice.voiceURI)));
        if(selected && !available.some(voice => voice.voiceURI === selected))
            voiceSelect.add(new Option(selected, selected));
        voiceSelect.value = selected;
        const missing = selected
            ? !available.some(voice => voice.voiceURI === selected)
            : !voices().length;
        status.textContent = missing ? unavailable(selected) : '';
        if(!missing) lastVoiceWarning = '';
        testButton.disabled = Boolean(missing);
    }

    async function speak(value, force = false) {
        if(!value) return;
        const available = allVoices();
        const voice = value.voice
            ? available.find(candidate => candidate.voiceURI === value.voice)
            : voices()[0];
        const speechLanguage = voice?.lang || language();
        const announcementKey = `${value.key}:${speechLanguage}:${value.voice}`;
        if(!force && announced.has(announcementKey)) return;
        const current = revision;
        if(!voice) {
            const message = unavailable(value.voice);
            status.textContent = message;
            if(lastVoiceWarning !== message) toast.warning(message, 7000);
            lastVoiceWarning = message;
            return;
        }
        try {
            const requestedShared = voice && value.voice
                ? await window.serverI18n.getSharedCatalogForLanguage(speechLanguage)
                : sharedCatalog();
            const shared = requestedShared?.translations?.moveSpeech ? requestedShared : sharedCatalog();
            const moveSpeech = shared?.translations?.moveSpeech;
            if(!moveSpeech) throw new Error('Move speech translations are unavailable.');
            notationPromise ??= api.getDynamicAssets().then(async assets => {
                const root = path => new URL(path, assets.root).href;
                const [notation, variant] = await Promise.all([
                    import(root('app/assets/js/misc/moveNotation.js')), import(root('app/assets/js/misc/variantSpeech.js'))
                ]);
                return { notation, variant };
            }).catch(error => { notationPromise = null; throw error; });
            const { notation, variant } = await notationPromise;
            const speech = { ...notation.getMoveSpeechConfig(), ...moveSpeech,
                variantSpeech: variant.getVariantSpeech(shared.translations.variantSpeech) };
            if(value.voice) speech.lang = voice.lang || speech.lang;
            const isCurrent = () => current === revision;
            let spoken = await notation.formatMoveNotationAsync(value.move, true, true, speech, isCurrent);
            if(!isCurrent()) return;
            if(!['piece', 'destination'].includes(value.move.hintDetail) && !notation.getMoveSan(value.move))
                throw new Error('Could not resolve legal chess notation for speech.');
            if(value.opponent) spoken = speech.opponent.replace('{move}', spoken);
            const utterance = new SpeechSynthesisUtterance(spoken);
            utterance.voice = voice;
            utterance.lang = speech.lang;
            utterance.rate = Math.max(0.1, value.rate / 50);
            utterance.onerror = event => {
                if(!['canceled', 'interrupted'].includes(event.error) && isCurrent()) {
                    announced.delete(announcementKey);
                    console.error('Move speech failed:', event.error);
                    toast.error(text('speechError'), 5000);
                }
            };
            synthesis.speak(utterance);
            if(!force) {
                announced.add(announcementKey);
                if(announced.size > 128) announced.delete(announced.values().next().value);
            }
        } catch(error) {
            if(current !== revision) return;
            console.error('Move speech failed:', error);
            toast.error(text('speechError'), 5000);
        }
    }

    function receive(value) {
        latest = value;
        cancel();
        if(value) timer = setTimeout(() => { void speak(value); }, 400);
    }
    api.onSpeech(receive);
    api.onVisibility(({ hidden }) => { if(hidden) { latest = null; cancel(); } });
    document.addEventListener('server-language-changed', () => {
        cancel();
        void window.serverI18n.ready.then(() => { refresh(); if(latest) receive(latest); });
    });
    document.addEventListener('independent-settings-filled', refresh);
    enabled.addEventListener('change', () => { if(!enabled.checked) { latest = null; cancel(); } });
    voiceSelect.addEventListener('change', () => { cancel(); refresh(); });
    synthesis?.addEventListener('voiceschanged', refresh);
    window.addEventListener('pagehide', cancel);
    testButton.addEventListener('click', () => {
        cancel();
        void speak({ key: 'preview', voice: voiceSelect.value,
            rate: Number(document.getElementById('ind-speechRate').value),
            move: { fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
                player: ['g1', 'f3'], playerUci: 'g1f3' } }, true);
    });
    refresh();
}
