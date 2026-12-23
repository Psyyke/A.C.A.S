import { DEFAULT_ZONOS_VOICE, ZONOS_VOICES, isBuiltinZonosVoice, isZonosClipVoice, normalizeZonosVoice, readBuiltinZonosVoiceCodes, readZonosVoice } from './zonos-voices.js';

export class ZonosSpeech {
    constructor(onProgress, onFatal) {
        this.onProgress = onProgress;
        this.onFatal = onFatal;
        this.pending = new Map();
        this.onMessage = event => {
            if(event.origin !== location.origin || event.source !== this.frame?.contentWindow) return;
            const data = event.data;
            if(data?.type === 'host-ready') {
                clearTimeout(this.loadTimer);
                this.resolveLoad?.();
                this.resolveLoad = this.rejectLoad = null;
                return;
            }
            if(data?.type === 'progress') { this.onProgress(data.progress); return; }
            if(data?.type === 'fatal') {
                const error = Object.assign(new Error(data.message), { gpuUnavailable: data.gpuUnavailable });
                this.onFatal(error);
                this.dispose(error);
                return;
            }
            const request = this.pending.get(data?.id);
            if(!request) return;
            this.pending.delete(data.id);
            if(data.aborted) request.reject(new DOMException(data.error || 'Speech cancelled.', 'AbortError'));
            else if(data.error) request.reject(Object.assign(new Error(data.error), { gpuUnavailable: data.gpuUnavailable }));
            else request.resolve(data.audio ? { audio: new Float32Array(data.audio), sampleRate: data.sampleRate } : undefined);
        };
        window.addEventListener('message', this.onMessage);
    }

    prepare() {
        return this.request('prepare');
    }

    async speak(text, voiceId = DEFAULT_ZONOS_VOICE, options = {}) {
        const selected = normalizeZonosVoice(voiceId);
        const custom = selected.startsWith('custom-');
        if(!custom && !ZONOS_VOICES.some(([id]) => id === selected)) throw new Error('The selected ZONOS voice is unavailable.');
        const builtin = isBuiltinZonosVoice(selected);
        const referenceCodes = builtin ? await readBuiltinZonosVoiceCodes() : null;
        const clip = isZonosClipVoice(selected) ? await readZonosVoice(selected) : null;
        return this.request('speak', {
            text,
            voiceId: selected,
            clip,
            ...(referenceCodes ? { referenceCodes } : {}),
            ...(options?.controls ? { controls: options.controls } : {}),
            ...(Number.isInteger(options?.seed) ? { seed: options.seed } : {})
        });
    }

    async request(type, payload = {}) {
        if(this.disposed) throw new DOMException('Speech cancelled.', 'AbortError');
        if(!this.frame) {
            const frame = this.frame = document.createElement('iframe');
            frame.hidden = true;
            frame.src = new URL('./vendor/zonos3/frame.html', import.meta.url).href;
            this.loaded = new Promise((resolve, reject) => {
                this.resolveLoad = resolve;
                frame.onerror = () => reject(new Error('Could not load the ZONOS voice runtime.'));
                this.rejectLoad = reject;
                this.loadTimer = setTimeout(() => reject(new Error('ZONOS voice runtime did not start.')), 30000);
            });
            document.body.appendChild(frame);
        }
        await this.loaded;
        if(!this.frame) throw new DOMException('Speech cancelled.', 'AbortError');
        return new Promise((resolve, reject) => {
            const id = crypto.randomUUID();
            this.pending.set(id, { type, resolve, reject });
            this.frame.contentWindow.postMessage({ type, id, ...payload }, location.origin);
        });
    }

    cancelPending() {
        const abortError = new DOMException('Speech cancelled.', 'AbortError');
        for(const [id, request] of [...this.pending.entries()]) {
            if(request.type !== 'speak') continue;
            this.pending.delete(id);
            try { this.frame?.contentWindow?.postMessage({ type: 'abort', id }, location.origin); } catch {}
            request.reject(abortError);
        }
    }

    dispose(error = new DOMException('Speech cancelled.', 'AbortError')) {
        this.disposed = true;
        this.rejectLoad?.(error);
        clearTimeout(this.loadTimer);
        this.resolveLoad = null;
        this.rejectLoad = null;
        for(const request of this.pending.values()) request.reject(error);
        this.pending.clear();
        this.frame?.remove();
        this.frame = null;
        window.removeEventListener('message', this.onMessage);
    }
}
