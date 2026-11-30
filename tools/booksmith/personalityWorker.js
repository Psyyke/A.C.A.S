import { estimatePersonality, playPersonalityBatch } from './personalityGames.js?v=personality-no-wrapped';
import { PersonalityEngine } from '../../app/assets/js/personality/engine.js';

let controller = null;
self.onmessage = async ({ data }) => {
    if(data.type === 'stop') { controller?.abort(); return; }
    if(controller) { self.postMessage({ type: 'error', message: 'A personality job is already running.' }); return; }
    controller = new AbortController();
    const onProgress = progress => self.postMessage({ type: 'progress', ...progress });
    try {
        let result;
        if(data.type === 'estimate') {
            const Maia = data.compareMaia ? (await import('./personalityMaia.js')).PersonalityMaia : null;
            const adapter = Maia ? await globalThis.navigator?.gpu?.requestAdapter() : null;
            const provider = adapter ? 'webgpu' : 'wasm';
            const PolicyEngine = Maia ? class extends Maia {
                constructor() { super({ provider }); }
            } : null;
            result = await estimatePersonality(data.text, data.player, { Engine: PersonalityEngine, signal: controller.signal,
                onProgress, binprop:data.binprop, maxSamples:data.maxSamples, timeframe:data.timeframe, fitDepth:data.fitDepth,
                fitSettings:true, tolerance:data.tolerance, searchLimits:data.searchLimits, PolicyEngine,
                compareFusion:data.compareFusion,
                ...(data.compareFusion ? { engineSettings:{ engine:'stockfish-18-lite-single', hashMb:32 } } : {}) });
            if(PolicyEngine) {
                result.report.policyProvider = provider;
                result.profile.estimate.policyProvider = provider;
            }
        }
        else if(data.type === 'batch') {
            let Engine = PersonalityEngine;
            if(data.profile.estimate?.recommendation?.engine === 'Fusion') {
                const options = data.profile.estimate.recommendation.settings?.options;
                if(!options || typeof options !== 'object' || Array.isArray(options))
                    throw new Error('The saved Fusion recommendation has invalid options.');
                const { PersonalityFusion } = await import('./personalityFusion.js');
                const adapter = await globalThis.navigator?.gpu?.requestAdapter();
                Engine = class extends PersonalityFusion {
                    constructor() { super({ provider:adapter ? 'webgpu' : 'wasm',
                        options }); }
                };
            } else if(data.profile.policyWeight > 0 || data.options.baselineProfile?.policyWeight > 0) {
                const { PersonalityMaia } = await import('./personalityMaia.js');
                const adapter = await globalThis.navigator?.gpu?.requestAdapter();
                const fitted = data.profile.policyWeight > 0 ? data.profile : data.options.baselineProfile;
                const elo = fitted.estimate?.recommendation?.settings?.elo ?? 1500;
                Engine = class extends PersonalityMaia {
                    constructor() { super({ provider:adapter ? 'webgpu' : 'wasm', elo }); }
                };
            } else if(data.profile.estimate?.recommendation?.settings?.engine) {
                const settings = data.profile.estimate.recommendation.settings;
                Engine = class extends PersonalityEngine {
                    constructor() { super({ engine:settings.engine, threads:settings.threads, hashMb:settings.hashMb }); }
                };
            }
            result = await playPersonalityBatch(data.profile, { ...data.options, Engine, signal: controller.signal, onProgress });
        }
        else throw new Error('Unknown personality job.');
        self.postMessage({ type: 'done', result });
    } catch(error) {
        self.postMessage({ type: error.name === 'AbortError' ? 'stopped' : 'error', message: error.message });
    } finally { controller = null; }
};
