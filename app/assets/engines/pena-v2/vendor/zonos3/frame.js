import { engine, localFetch } from './engine.js';
import { DEFAULT_ZONOS_VOICE, isBuiltinZonosVoice, isZonosClipVoice, readBuiltinZonosVoiceCodes, readZonosVoice } from '../../zonos-voices.js';
import { normalizeZonosText, stableZonosSeed, stripSpeechEmotionTags, zonosSpeechPlan } from '../../zonos-numbers.js';

const base = 'https://huggingface.co/Zyphra/ZONOS3-Mini/resolve/2921b8821772b0bd10a04456863d21abf9d2f283/web/';
const gpuUnavailable = message => /WebGPU is not available|No WebGPU adapter found|GPU device lost|WebGPU out of memory/i.test(message);
const send = (data, transfer = []) => parent.postMessage(data, location.origin, transfer);
const session = crypto.randomUUID();
const customVoices = new Map();
const activeGenerations = new Map();
let engineInitialized = false;
let engineInitPromise = null;

function inspectZonosAudio(buffer, sampleRate, text) {
    if(!buffer || !buffer.byteLength || buffer.byteLength % 4) {
        return { ok: false, reason: 'ZONOS returned invalid audio.' };
    }
    const pcm = new Float32Array(buffer);
    let peak = 0;
    let sumSq = 0;
    let clipped = 0;
    for(let i = 0; i < pcm.length; i++) {
        const sample = pcm[i];
        if(!Number.isFinite(sample)) {
            return { ok: false, reason: 'ZONOS returned non-finite audio.' };
        }
        const abs = Math.abs(sample);
        if(abs > peak) peak = abs;
        if(abs >= 0.96) clipped++;
        sumSq += sample * sample;
    }
    const rms = Math.sqrt(sumSq / pcm.length);
    const clippedRatio = clipped / pcm.length;
    const duration = pcm.length / Math.max(1, sampleRate);
    // Real ZONOS3 codec frames are 2940 samples each (~67ms); skip silence/distortion/duration
    // heuristics only for tiny synthetic buffers (< 64 samples).
    if(pcm.length >= 64) {
        if(peak < 0.005 || rms < 0.0008) {
            return { ok: false, reason: 'ZONOS returned silent audio.' };
        }
        // Only reject severe static/broken clipping; normal loud speech is leveled by normalizeZonosAudio.
        if(clippedRatio > 0.12) {
            return { ok: false, reason: `ZONOS returned severely clipped audio (${(clippedRatio * 100).toFixed(1)}%).` };
        }
        const wordCount = (String(text || '').match(/[\p{L}\p{N}'’-]+/gu) || []).length;
        const minDuration = wordCount >= 6 ? Math.min(2.0, wordCount * 0.11) : 0.10;
        if(duration < minDuration) {
            return { ok: false, reason: `ZONOS returned truncated audio (${duration.toFixed(2)}s for ${wordCount} words).` };
        }
    }
    return { ok: true };
}

async function ensureEngineInit() {
    if(engineInitialized) return;
    engineInitPromise ??= engine.init(progress => {
        if(!engineInitialized) send({ type: 'progress', progress: { ...progress, file: 'ZONOS3' } });
    }, { base }).then(() => {
        engineInitialized = true;
    }, error => {
        engineInitPromise = null;
        throw error;
    });
    return engineInitPromise;
}

async function base64(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}

async function speakerId(id, clip) {
    if(!isZonosClipVoice(id)) return id;
    if(!customVoices.has(id)) {
        const pending = (async () => {
            const source = clip instanceof Blob ? clip : null;
            if(!(source instanceof Blob)) throw new Error('The ZONOS voice audio is missing.');
            const encoded = await base64(source);
            const response = await localFetch('/v2/speakers', {
                method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TTS-Session-ID': session },
                body: JSON.stringify({ speaker_audio_base64: encoded })
            });
            if(!response.ok) throw new Error(`Could not load the custom voice (${response.status}): ${await response.text()}`);
            const voice = await response.json();
            if(!voice.id || typeof voice.id !== 'string') throw new Error('ZONOS returned an invalid custom voice.');
            return voice.id;
        })();
        customVoices.set(id, pending);
        pending.catch(() => { if(customVoices.get(id) === pending) customVoices.delete(id); });
    }
    return customVoices.get(id);
}

engine.onFatal(message => send({ type: 'fatal', message, gpuUnavailable: gpuUnavailable(message) }));
engine.onEncoderProgress?.(progress => send({ type: 'progress', progress: { ...progress, file: 'ZONOS3' } }));

window.addEventListener('message', async event => {
    if(event.origin !== location.origin || event.source !== parent) return;
    if(event.data?.type === 'abort') {
        const controller = activeGenerations.get(event.data.id);
        if(controller) {
            activeGenerations.delete(event.data.id);
            controller.abort();
        }
        return;
    }
    if(!['prepare', 'speak'].includes(event.data?.type)) return;
    const { id, text, type, voiceId = DEFAULT_ZONOS_VOICE, clip, referenceCodes, controls, seed } = event.data;
    const abortController = type === 'speak' ? new AbortController() : null;
    if(abortController) activeGenerations.set(id, abortController);
    try {
        await ensureEngineInit();
        if(abortController?.signal.aborted) throw new DOMException('Speech cancelled.', 'AbortError');
        if(type === 'prepare') { send({ id }); return; }
        const codes = Array.isArray(referenceCodes) && referenceCodes.length
            ? referenceCodes
            : (isBuiltinZonosVoice(voiceId) ? await readBuiltinZonosVoiceCodes() : null);
        if(isBuiltinZonosVoice(voiceId) && !codes?.length) {
            throw new Error('The built-in Pena voice reference codes could not be loaded.');
        }
        const isClip = isZonosClipVoice(voiceId);
        const usePreencodedReference = Boolean(codes?.length);
        const selected = usePreencodedReference ? null : await speakerId(voiceId, clip);
        const useReferenceMode = usePreencodedReference || !isClip;
        const plan = zonosSpeechPlan(text, { controls });
        const requestSeed = Number.isInteger(seed) ? seed : stableZonosSeed(voiceId);
        const isBuiltinPena = isBuiltinZonosVoice(voiceId);
        const decodeContextFrames = isBuiltinPena && codes?.length
            ? Math.min(96, codes.length)
            : 45;
        const basePayload = {
            language: 'en_us',
            laci: true,
            stream: false,
            speaker_mode: useReferenceMode ? 'reference' : 'embedding',
            ...(usePreencodedReference
                ? { speaker_reference_codes: codes }
                : { speaker_embedding_id: selected }),
            format: 'pcm',
            seed: requestSeed,
            ...(useReferenceMode ? {
                decode_context: true,
                decode_context_frames: decodeContextFrames,
                silence_prefill_frames: 8
            } : {}),
            // Keep Pena's calm deep register and Finnish English cadence locked through
            // the final words: full reference decode context (~6.4s vs 2s default), tighter
            // sampling (0.54 / 0.58), and softer repetition_penalty (1.6 vs 2.4) prevent both
            // accent drift toward generic US English and high-pitched breathless endings.
            temperature: isBuiltinPena ? 0.54 : 0.60,
            top_p: isBuiltinPena ? 0.58 : 0.64,
            repetition_penalty: 1.65,
            repetition_window: 64,
            fade_out_ms: 45
        };
        const minimalFallbackPayload = {
            language: 'en_us',
            laci: true,
            stream: false,
            speaker_mode: useReferenceMode ? 'reference' : 'embedding',
            ...(usePreencodedReference
                ? { speaker_reference_codes: codes }
                : { speaker_embedding_id: selected }),
            format: 'pcm',
            seed: requestSeed,
            ...(useReferenceMode ? { decode_context: true } : {})
        };
        const generate = body => localFetch('/v2/generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-TTS-Session-ID': session },
            body: JSON.stringify(body),
            signal: abortController.signal
        });
        const cleanFallbackText = normalizeZonosText(stripSpeechEmotionTags(text));
        const attempts = [
            {
                ...basePayload,
                text: plan.text,
                ...(plan.controls && Object.keys(plan.controls).length ? { controls: plan.controls } : {})
            },
            {
                ...minimalFallbackPayload,
                seed: ((requestSeed + 29989) % 0x7ffffffe) + 1,
                text: cleanFallbackText || plan.text
            }
        ];
        let audio = null;
        let lastError = 'ZONOS returned invalid audio.';
        for(let i = 0; i < attempts.length; i++) {
            if(abortController.signal.aborted) throw new DOMException('Speech cancelled.', 'AbortError');
            const response = await generate(attempts[i]);
            if(!response.ok) {
                const detail = await response.text();
                lastError = `ZONOS speech failed (${response.status}): ${detail}`;
                if(gpuUnavailable(detail)) throw new Error(lastError);
                continue;
            }
            const candidate = await response.arrayBuffer();
            const check = inspectZonosAudio(candidate, 44100, text);
            if(check.ok) {
                audio = candidate;
                break;
            }
            lastError = check.reason;
        }
        if(!audio) throw new Error(lastError);
        send({ id, audio, sampleRate: 44100 }, [audio]);
    } catch(error) {
        if(error?.name === 'AbortError' || abortController?.signal.aborted) {
            send({ id, error: 'Speech cancelled.', aborted: true });
        } else {
            const message = error?.message || String(error);
            send({ id, error: message, gpuUnavailable: gpuUnavailable(message) });
        }
    } finally {
        if(abortController && activeGenerations.get(id) === abortController) {
            activeGenerations.delete(id);
        }
    }
});

send({ type: 'host-ready' });
