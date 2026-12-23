import { DEFAULT_VOICE } from './assets.js';
import { BROWSER_FALLBACK_SPEECH_RATE, DEFAULT_ZONOS_VOICE, normalizeZonosVoice } from './zonos-voices.js';
import { isMobileDevice } from './platform.js';

// Pena is one global helper, so its settings live outside profiles.
export const penaDefaults = Object.freeze({
    penaEnabled: false,
    penaMode: 'instant',
    penaModel: '',
    penaCoaching: true,
    penaSpeech: 'neural',
    penaZonosVoice: DEFAULT_ZONOS_VOICE,
    penaBrowserVoice: 'auto',
    penaVoice: DEFAULT_VOICE,
    penaSpeaker: 0,
    penaSpeechRate: 1,
    penaTeacher: true,
    penaVoicePause: 1.2,
    penaOnlyWhenAsked: false,
    penaChattiness: 'normal',
    penaSkillLevel: 'auto',
    penaPreset: '12',
    penaEffort: 'auto',
    penaThinkingTokens: 1536,
    penaTemperature: 0.3,
    penaLora: 'pena',
    penaLoraScale: 1,
    penaLoraFile: '',
    penaSystemPrompt: ''
});

// Stockfish checks every move Pena suggests at this depth while coaching is on.
export const PENA_CHECK_DEPTH = 12;

/**
 * Automatically chooses optimal effort, thinking token budget, and temperature
 * per interaction type so players get peak coaching quality without manual knobs.
 */
export function autoModelTuning({ automatic = false, plain = false, raw = false, critical = false, question = '' } = {}) {
    if(raw || plain) {
        return { effort: 'low', thinkingTokens: 512, temperature: 0.65 };
    }
    if(automatic) {
        return {
            effort: 'auto',
            thinkingTokens: critical ? 768 : 512,
            temperature: 0.35
        };
    }
    const deepWhy = /\b(?:why|brilliant|blunder|sacrifice|endgame|plan|explain|400\s*elo|dumb\s+it\s+down)\b/i.test(String(question || ''));
    return {
        effort: 'auto',
        thinkingTokens: deepWhy ? 1024 : 768,
        temperature: 0.3
    };
}

// Changing these needs the model loaded again.
export const penaModelKeys = Object.freeze(['penaMode', 'penaPreset', 'penaLora', 'penaLoraScale', 'penaLoraFile']);
export const penaModes = Object.freeze(['auto', 'desktop', 'lite', 'instant']);
export const penaEfforts = Object.freeze(['auto', 'none', 'low', 'medium', 'high']);
export const penaLoraModes = Object.freeze(['pena', 'off', 'custom']);
export const penaChattinessModes = Object.freeze(['quiet', 'normal', 'chatty']);

export const penaPreferenceKeys = Object.keys(penaDefaults);

export function effectivePenaSettings(preferences, {
    mobile = typeof navigator !== 'undefined' && isMobileDevice(navigator)
} = {}) {
    const defaultSpeech = mobile ? 'browser' : 'neural';
    const defaultSpeechRate = mobile ? BROWSER_FALLBACK_SPEECH_RATE : 1;
    const profile = {
        mode: 'instant',
        defaultSpeech,
        defaultSpeechRate
    };
    const speechEngine = mobile && preferences?.penaSpeech === 'neural' && !preferences?._explicitSpeech
        ? 'browser'
        : (preferences?.penaSpeech || profile.defaultSpeech);
    const speechRate = mobile && !preferences?._explicitSpeechRate
        ? BROWSER_FALLBACK_SPEECH_RATE
        : (Number(preferences?.penaSpeechRate) || profile.defaultSpeechRate);
    return {
        ...preferences,
        penaMode: profile.mode,
        penaSpeech: speechEngine,
        penaSpeechRate: speechRate,
        runtimeProfile: profile
    };
}

export async function getPenaPreferences(instanceID, env) {
    const values = await Promise.all(penaPreferenceKeys.map(key =>
        GET_GM_CFG_BASE_VALUE(key, key === 'penaZonosVoice' || key === 'penaBrowserVoice' ? null : instanceID, false)));
    const raw = Object.fromEntries(penaPreferenceKeys.map((key, index) => [key, values[index]]));
    const mobile = env?.mobile ?? (typeof navigator !== 'undefined' && isMobileDevice(navigator));
    const result = Object.fromEntries(penaPreferenceKeys.map((key, index) =>
        [key, values[index] ?? penaDefaults[key]]));
    if(mobile) {
        // Avoid ZONOS3 mobile OOM by defaulting mobile speech to calm browser TTS unless explicitly saved.
        if(raw.penaSpeech === null || raw.penaSpeech === undefined) result.penaSpeech = 'browser';
        if(raw.penaSpeechRate === null || raw.penaSpeechRate === undefined) result.penaSpeechRate = BROWSER_FALLBACK_SPEECH_RATE;
    }
    result.penaZonosVoice = normalizeZonosVoice(result.penaZonosVoice);
    result.penaVoicePause = Number(result.penaVoicePause);
    if(!Number.isFinite(result.penaVoicePause) || result.penaVoicePause < 0.8 || result.penaVoicePause > 8)
        throw new Error('Pena voice pause must be from 0.8 to 8 seconds.');
    result.languageCode = 'en';
    result.languageName = 'English';
    if(!result.penaVoice) result.penaVoice = DEFAULT_VOICE;
    return normalizeModelPreferences(result);
}

/** Out-of-range model settings fall back to their defaults instead of blocking Pena. */
export function normalizeModelPreferences(result) {
    const number = (key, min, max, integer = false) => {
        const value = Number(result[key]);
        result[key] = Number.isFinite(value) && value >= min && value <= max && (!integer || Number.isInteger(value)) ? value : penaDefaults[key];
    };
    result.penaPreset = String(result.penaPreset) === '16' ? '16' : '12';
    result.penaMode = 'instant';
    result.penaCoaching = true;
    if(!penaChattinessModes.includes(result.penaChattiness)) result.penaChattiness = penaDefaults.penaChattiness;
    number('penaThinkingTokens', 64, 4096, true);
    number('penaTemperature', 0, 1.5);
    number('penaLoraScale', 0, 2);
    // Graceful migration: drop retired penaHideMoves and penaVisualDuration if present from older localStorage configs.
    if('penaHideMoves' in result) delete result.penaHideMoves;
    if('penaVisualDuration' in result) delete result.penaVisualDuration;
    for(const key of ['penaLoraFile', 'penaSystemPrompt'])
        result[key] = typeof result[key] === 'string' ? result[key] : '';
    return result;
}


