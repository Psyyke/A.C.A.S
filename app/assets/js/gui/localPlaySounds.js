// Self-contained Web Audio physical-modeling wooden chess sound synthesizer
// exclusively for Play vs A.C.A.S.
// Uses pure impulse-driven 2-pole wood modal resonator banks (zero free-running sine
// oscillators) for authentic walnut/boxwood/ebony "thock" acoustics: warm mid-low sweet
// spot, crisp tactile captures, and organic wooden positive vs. negative feedback.

const SAMPLE_RATE_FALLBACK = 44100;

function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function biquadLowpass(input, sampleRate, cutoffHz, q = 0.707) {
    const out = new Float32Array(input.length);
    const clampedFreq = Math.max(90, Math.min(cutoffHz, sampleRate * 0.45));
    const w0 = (2 * Math.PI * clampedFreq) / sampleRate;
    const alpha = Math.sin(w0) / (2 * q);
    const cosw0 = Math.cos(w0);
    const a0 = 1 + alpha;
    const b1 = (1 - cosw0) / a0;
    const b0 = b1 * 0.5;
    const b2 = b0;
    const a1 = (-2 * cosw0) / a0;
    const a2 = (1 - alpha) / a0;

    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for(let i = 0; i < input.length; i++) {
        const x0 = input[i];
        const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        out[i] = y0;
        x2 = x1; x1 = x0;
        y2 = y1; y1 = y0;
    }
    return out;
}

function biquadHighpass(input, sampleRate, cutoffHz, q = 0.707) {
    const out = new Float32Array(input.length);
    const clampedFreq = Math.max(20, Math.min(cutoffHz, sampleRate * 0.45));
    const w0 = (2 * Math.PI * clampedFreq) / sampleRate;
    const alpha = Math.sin(w0) / (2 * q);
    const cosw0 = Math.cos(w0);
    const a0 = 1 + alpha;
    const b0 = ((1 + cosw0) * 0.5) / a0;
    const b1 = -(1 + cosw0) / a0;
    const b2 = b0;
    const a1 = (-2 * cosw0) / a0;
    const a2 = (1 - alpha) / a0;

    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for(let i = 0; i < input.length; i++) {
        const x0 = input[i];
        const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        out[i] = y0;
        x2 = x1; x1 = x0;
        y2 = y1; y1 = y0;
    }
    return out;
}

function biquadBandpass(input, sampleRate, freq, q) {
    const out = new Float32Array(input.length);
    const clampedFreq = Math.max(45, Math.min(freq, sampleRate * 0.44));
    const w0 = (2 * Math.PI * clampedFreq) / sampleRate;
    const alpha = Math.sin(w0) / (2 * q);
    const cosw0 = Math.cos(w0);
    const a0 = 1 + alpha;
    const b0 = alpha / a0;
    const b2 = -alpha / a0;
    const a1 = (-2 * cosw0) / a0;
    const a2 = (1 - alpha) / a0;

    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for(let i = 0; i < input.length; i++) {
        const x0 = input[i];
        const y0 = b0 * x0 + b2 * x2 - a1 * y1 - a2 * y2;
        out[i] = y0;
        x2 = x1; x1 = x0;
        y2 = y1; y1 = y0;
    }
    return out;
}

// 2-pole damped physical wood modal resonator excited purely by an impact force signal.
function accumulateWoodMode(out, exciter, sampleRate, freqHz, decaySec, gain) {
    const f = Math.max(60, Math.min(freqHz, sampleRate * 0.43));
    const w0 = (2 * Math.PI * f) / sampleRate;
    const r = Math.exp(-1 / Math.max(8, decaySec * sampleRate));
    const a1 = 2 * r * Math.cos(w0);
    const a2 = -(r * r);
    const norm = Math.sin(w0) * Math.sqrt(Math.max(1e-6, 1 - r * r)) * gain;

    let y1 = 0, y2 = 0;
    for(let i = 0; i < out.length; i++) {
        const y0 = exciter[i] * norm + a1 * y1 + a2 * y2;
        out[i] += y0;
        y2 = y1;
        y1 = y0;
    }
}

function addInto(target, source, offsetSamples, gain = 1) {
    const start = Math.max(0, Math.round(offsetSamples));
    const end = Math.min(target.length, start + source.length);
    for(let i = start; i < end; i++) {
        target[i] += source[i - start] * gain;
    }
}

function finishWoodBuffer(samples, sampleRate, {
    targetPeak = 0.82,
    drive = 1.22,
    lowpassHz = 2750,
    highpassHz = 95
} = {}) {
    let processed = biquadHighpass(samples, sampleRate, highpassHz, 0.72);
    processed = biquadLowpass(processed, sampleRate, lowpassHz, 0.72);

    let peak = 0;
    for(let i = 0; i < processed.length; i++) {
        const a = Math.abs(processed[i]);
        if(a > peak) peak = a;
    }
    if(peak < 1e-6) return processed;

    const norm = 1 / peak;
    const tanhPos = Math.tanh(drive);
    const fadeLen = Math.min(260, Math.floor(processed.length * 0.14));
    for(let i = 0; i < processed.length; i++) {
        const x = processed[i] * norm;
        const shaped = x >= 0
            ? Math.tanh(x * drive) / tanhPos
            : Math.tanh(x * (drive * 0.94)) / tanhPos;
        const fade = i >= processed.length - fadeLen ? (processed.length - i) / fadeLen : 1;
        processed[i] = shaped * targetPeak * fade;
    }
    return processed;
}

// Generates a realistic physical wood-on-wood elastic contact force + fibrous wood-grain burst
function buildWoodContactExciter(len, sampleRate, rand, {
    strikeMs = 0.34,
    grainDecayMs = 2.6,
    grainMix = 0.85,
    hardness = 1.0
} = {}) {
    const exc = new Float32Array(len);
    const strikeSec = Math.max(0.00018, (strikeMs / hardness) / 1000);
    const grainDecaySec = Math.max(0.0008, grainDecayMs / 1000);
    let prevW = 0;

    for(let i = 0; i < len; i++) {
        const t = i / sampleRate;
        // Fast zero-mean wood-contact elastic force derivative (excites mid & upper wood formants cleanly without DC thump)
        const u = t / strikeSec;
        const clickForce = u < 1
            ? Math.sin(u * Math.PI) * (1 - 1.35 * u)
            : 0;

        // Broadband wood-fiber velvet roughness during surface compression
        const w = rand() * 2 - 1;
        const woodNoise = w * 0.68 + prevW * 0.32;
        prevW = w;
        const grainEnv = Math.sin(Math.min(1, t / 0.00028) * (Math.PI * 0.5))
            * Math.exp(-t / grainDecaySec);
        const velvet = (rand() > 0.78 ? (rand() * 2 - 1) * 0.9 : 0) * Math.exp(-t / (grainDecaySec * 0.8));

        exc[i] = clickForce * 1.15 + (woodNoise + velvet) * grainEnv * grainMix;
    }
    return exc;
}

// Weighted Staunton hardwood piece set onto an inlaid walnut board ("thock"):
// Warm mid-low body (230-620 Hz) + crisp natural wood grain (800-2100 Hz), zero harsh >3kHz snap, zero bass mud.
function synthesizeHardwoodMove(sampleRate, {
    seed = 101,
    pitchScale = 1.0,
    weight = 1.0,
    hardness = 1.0,
    settle = true,
    settleDelayMs = 9.5,
    durSec = 0.082
} = {}) {
    const len = Math.floor(sampleRate * durSec);
    const rand = mulberry32(seed);
    const exc = buildWoodContactExciter(len, sampleRate, rand, {
        strikeMs: 0.36,
        grainDecayMs: 2.8,
        grainMix: 0.85,
        hardness
    });

    const out = new Float32Array(len);

    // Coupled inlaid walnut board + turned boxwood piece modal frequencies (inharmonic real wood ratios)
    const modes = [
        { f: 196 * pitchScale, d: 0.0105 * weight, g: 0.42 * weight }, // Tight walnut tabletop chest (short, non-boomy)
        { f: 318 * pitchScale, d: 0.0115 * weight, g: 0.68 },          // Core hardwood piece mass
        { f: 486 * pitchScale, d: 0.0088,          g: 0.82 },          // Primary walnut "thock" body
        { f: 695 * pitchScale, d: 0.0064,          g: 0.74 * hardness }, // Boxwood cylinder knock
        { f: 1040 * pitchScale, d: 0.0044,         g: 0.56 * hardness }, // Wood-rim definition
        { f: 1520 * pitchScale, d: 0.0030,         g: 0.38 * hardness }, // Natural wood grain articulation
        { f: 2080 * pitchScale, d: 0.0020,         g: 0.20 * hardness }  // Soft tactile surface presence
    ];

    for(const m of modes) {
        accumulateWoodMode(out, exc, sampleRate, m.f, m.d, m.g);
    }

    // Direct felt-and-wood contact texture
    const surfaceMid = biquadBandpass(exc, sampleRate, 760 * pitchScale, 1.5);
    const surfaceKnock = biquadBandpass(exc, sampleRate, 1420 * pitchScale, 1.9);
    for(let i = 0; i < len; i++) {
        out[i] += surfaceMid[i] * 0.55 + surfaceKnock[i] * 0.42 * hardness;
    }

    // Micro base-rim flatten settle (opposite edge of weighted piece base kissing the board 9-11ms later)
    if(settle) {
        const settleTap = synthesizeHardwoodMove(sampleRate, {
            seed: seed + 149,
            pitchScale: pitchScale * 1.15,
            weight: weight * 0.52,
            hardness: hardness * 0.92,
            settle: false,
            durSec: 0.045
        });
        addInto(out, settleTap, (settleDelayMs / 1000) * sampleRate, 0.24);
    }

    return out;
}

// Crisp dry hardwood piece-against-piece collision clack (when two wooden pieces knock during capture)
function synthesizePieceClack(sampleRate, {
    seed = 201,
    pitchScale = 1.0,
    hardness = 1.15,
    durSec = 0.044
} = {}) {
    const len = Math.floor(sampleRate * durSec);
    const rand = mulberry32(seed);
    const exc = buildWoodContactExciter(len, sampleRate, rand, {
        strikeMs: 0.24,
        grainDecayMs: 1.9,
        grainMix: 0.92,
        hardness
    });

    const out = new Float32Array(len);
    const modes = [
        { f: 460 * pitchScale,  d: 0.0058, g: 0.58 },
        { f: 745 * pitchScale,  d: 0.0052, g: 0.88 },
        { f: 1165 * pitchScale, d: 0.0038, g: 0.82 * hardness },
        { f: 1740 * pitchScale, d: 0.0026, g: 0.56 * hardness },
        { f: 2320 * pitchScale, d: 0.0018, g: 0.30 * hardness }
    ];
    for(const m of modes) {
        accumulateWoodMode(out, exc, sampleRate, m.f, m.d, m.g);
    }

    const snap = biquadBandpass(exc, sampleRate, 1280 * pitchScale, 1.7);
    for(let i = 0; i < len; i++) {
        out[i] += snap[i] * 0.65;
    }
    return out;
}

// Hollow carved rosewood / walnut chamber knock (like tapping a solid hollow chess box or temple block:
// fast 14-28ms wooden cavity decay so positive lifts & negative drops sound 100% physical wood, never musical synth!)
function synthesizeHollowWoodKnock(sampleRate, cavityFreq, {
    seed = 301,
    decay = 0.018,
    hardness = 1.0,
    durSec = 0.075
} = {}) {
    const len = Math.floor(sampleRate * durSec);
    const rand = mulberry32(seed);
    const exc = buildWoodContactExciter(len, sampleRate, rand, {
        strikeMs: 0.32,
        grainDecayMs: 2.2,
        grainMix: 0.82,
        hardness
    });

    const out = new Float32Array(len);
    // Inharmonic wooden box/block modes (1 : 1.54 : 2.27 : 3.12), tightly damped like real dry hardwood
    accumulateWoodMode(out, exc, sampleRate, cavityFreq,         decay,        0.92);
    accumulateWoodMode(out, exc, sampleRate, cavityFreq * 1.54,  decay * 0.62, 0.68);
    accumulateWoodMode(out, exc, sampleRate, cavityFreq * 2.27,  decay * 0.38, 0.46 * hardness);
    accumulateWoodMode(out, exc, sampleRate, Math.min(2550, cavityFreq * 3.12), decay * 0.24, 0.26 * hardness);

    const woodShell = biquadBandpass(exc, sampleRate, Math.min(2100, cavityFreq * 1.9), 1.8);
    for(let i = 0; i < len; i++) {
        out[i] += woodShell[i] * 0.52;
    }
    return out;
}

// Subtle felt-on-wood slide whisper (used during castling rook slide & piece scoop)
function synthesizeFeltSlide(sampleRate, {
    seed = 401,
    durSec = 0.055,
    centerHz = 920
} = {}) {
    const len = Math.floor(sampleRate * durSec);
    const rand = mulberry32(seed);
    const raw = new Float32Array(len);
    let lp = 0;
    for(let i = 0; i < len; i++) {
        const u = i / len;
        const env = Math.sin(u * Math.PI) * (1 - 0.35 * u);
        lp = lp * 0.55 + (rand() * 2 - 1) * 0.45;
        raw[i] = lp * env;
    }
    return biquadBandpass(raw, sampleRate, centerHz, 1.4);
}

export function buildSoundBuffersPCM(sampleRate = SAMPLE_RATE_FALLBACK) {
    // 1. Human normal moves — 3 tightly matched walnut/boxwood micro-variations (warm, crisp ~540-620 Hz sweet spot)
    const moveVariants = [
        { seed: 105, pitchScale: 0.98, settleDelayMs: 9.6,  lowpassHz: 2680 },
        { seed: 103, pitchScale: 1.01, settleDelayMs: 9.0,  lowpassHz: 2740 },
        { seed: 109, pitchScale: 0.96, settleDelayMs: 10.2, lowpassHz: 2640 }
    ].map(cfg => finishWoodBuffer(
        synthesizeHardwoodMove(sampleRate, {
            seed: cfg.seed,
            pitchScale: cfg.pitchScale,
            weight: 1.0,
            hardness: 1.02,
            settleDelayMs: cfg.settleDelayMs
        }),
        sampleRate,
        { targetPeak: 0.78, drive: 1.20, lowpassHz: cfg.lowpassHz, highpassHz: 105 }
    ));

    // 2. Opponent (A.C.A.S) normal moves — denser, ~12% deeper rosewood/ebony placement (~410-480 Hz sweet spot)
    const opponentVariants = [
        { seed: 201, pitchScale: 0.89, settleDelayMs: 10.4, lowpassHz: 2380 },
        { seed: 207, pitchScale: 0.87, settleDelayMs: 11.0, lowpassHz: 2320 },
        { seed: 211, pitchScale: 0.91, settleDelayMs: 9.8,  lowpassHz: 2440 }
    ].map(cfg => finishWoodBuffer(
        synthesizeHardwoodMove(sampleRate, {
            seed: cfg.seed,
            pitchScale: cfg.pitchScale,
            weight: 1.06,
            hardness: 0.96,
            settleDelayMs: cfg.settleDelayMs
        }),
        sampleRate,
        { targetPeak: 0.76, drive: 1.20, lowpassHz: cfg.lowpassHz, highpassHz: 98 }
    ));

    // 3A. POSITIVE Capture - Human eats an opponent pawn/minor piece:
    // Warm lower-pitched boxwood contact + soft felt scoop -> plush weighted walnut board lock ("thock")
    const buildCapturePositive = ({ seedBase, pitchMul, plantDelaySec, lowpassHz }) => {
        const buf = new Float32Array(Math.floor(sampleRate * 0.165));
        const bodyTouch = synthesizeHardwoodMove(sampleRate, {
            seed: seedBase + 1, pitchScale: 0.88 * pitchMul, weight: 1.04, hardness: 0.88, settle: false, durSec: 0.046
        });
        const clack = synthesizePieceClack(sampleRate, {
            seed: seedBase + 2, pitchScale: 0.78 * pitchMul, hardness: 0.88
        });
        const scoop = synthesizeFeltSlide(sampleRate, {
            seed: seedBase + 3, durSec: 0.036, centerHz: 720 * pitchMul
        });
        const jostle = synthesizePieceClack(sampleRate, {
            seed: seedBase + 4, pitchScale: 0.85 * pitchMul, hardness: 0.84
        });
        const plant = synthesizeHardwoodMove(sampleRate, {
            seed: seedBase + 5, pitchScale: 0.86 * pitchMul, weight: 1.32, hardness: 0.92, settleDelayMs: 10.8
        });
        const liftKnock1 = synthesizeHollowWoodKnock(sampleRate, 295 * pitchMul, {
            seed: seedBase + 6, decay: 0.016, hardness: 0.86
        });
        const liftKnock2 = synthesizeHollowWoodKnock(sampleRate, 380 * pitchMul, {
            seed: seedBase + 7, decay: 0.019, hardness: 0.88
        });

        addInto(buf, bodyTouch, 0, 0.54);
        addInto(buf, clack, 0, 0.62);
        addInto(buf, scoop, sampleRate * 0.005, 0.30);
        addInto(buf, liftKnock1, sampleRate * 0.006, 0.24);
        addInto(buf, jostle, sampleRate * 0.013, 0.28);
        addInto(buf, plant, sampleRate * plantDelaySec, 1.28);
        addInto(buf, liftKnock2, sampleRate * (plantDelaySec + 0.002), 0.30);
        return finishWoodBuffer(buf, sampleRate, {
            targetPeak: 0.84, drive: 1.22, lowpassHz, highpassHz: 78
        });
    };
    const capturePositiveVariants = [
        { seedBase: 300, pitchMul: 1.00, plantDelaySec: 0.031, lowpassHz: 2150 },
        { seedBase: 340, pitchMul: 0.96, plantDelaySec: 0.032, lowpassHz: 1920 },
        { seedBase: 300, pitchMul: 0.97, plantDelaySec: 0.033, lowpassHz: 2050 }
    ].map(buildCapturePositive);
    const capturePositive = capturePositiveVariants[0];

    // 3B. POSITIVE Heavy Capture - Human eats a Rook or Queen (deep weighted wood contact + commanding walnut lock)
    const capturePositiveHeavy = (() => {
        const buf = new Float32Array(Math.floor(sampleRate * 0.185));
        const bodyTouch = synthesizeHardwoodMove(sampleRate, {
            seed: 311, pitchScale: 0.80, weight: 1.24, hardness: 0.82, settle: false, durSec: 0.050
        });
        const clack1 = synthesizePieceClack(sampleRate, { seed: 312, pitchScale: 0.72, hardness: 0.82 });
        const scoop = synthesizeFeltSlide(sampleRate, { seed: 313, durSec: 0.040, centerHz: 600 });
        const clack2 = synthesizePieceClack(sampleRate, { seed: 314, pitchScale: 0.78, hardness: 0.78 });
        const plant = synthesizeHardwoodMove(sampleRate, {
            seed: 315, pitchScale: 0.78, weight: 1.50, hardness: 0.86, settleDelayMs: 11.6
        });
        const lift1 = synthesizeHollowWoodKnock(sampleRate, 260, { seed: 316, decay: 0.018, hardness: 0.82 });
        const lift2 = synthesizeHollowWoodKnock(sampleRate, 330, { seed: 317, decay: 0.021, hardness: 0.84 });
        const lift3 = synthesizeHollowWoodKnock(sampleRate, 395, { seed: 318, decay: 0.020, hardness: 0.84 });

        addInto(buf, bodyTouch, 0, 0.72);
        addInto(buf, clack1, 0, 0.34);
        addInto(buf, scoop, sampleRate * 0.005, 0.26);
        addInto(buf, lift1, sampleRate * 0.006, 0.30);
        addInto(buf, clack2, sampleRate * 0.014, 0.18);
        addInto(buf, plant, sampleRate * 0.035, 1.50);
        addInto(buf, lift2, sampleRate * 0.036, 0.36);
        addInto(buf, lift3, sampleRate * 0.046, 0.24);
        return finishWoodBuffer(buf, sampleRate, { targetPeak: 0.87, drive: 1.24, lowpassHz: 1750, highpassHz: 72 });
    })();

    // 3C. NEGATIVE Capture — A.C.A.S eats one of the human's pieces:
    // Feels like your piece being knocked off the board into the hollow wooden side tray (darker downward wood drop)
    const captureNegative = (() => {
        const buf = new Float32Array(Math.floor(sampleRate * 0.18));
        const bump = synthesizePieceClack(sampleRate, { seed: 321, pitchScale: 0.82, hardness: 0.94 });
        const darkPlant = synthesizeHardwoodMove(sampleRate, {
            seed: 322, pitchScale: 0.78, weight: 1.28, hardness: 0.84, settle: false
        });
        const trayDrop1 = synthesizeHollowWoodKnock(sampleRate, 355, { seed: 323, decay: 0.018, hardness: 0.90 });
        const trayDrop2 = synthesizeHollowWoodKnock(sampleRate, 232, { seed: 324, decay: 0.025, hardness: 0.84 });

        addInto(buf, bump, 0, 0.84);
        addInto(buf, trayDrop1, sampleRate * 0.006, 0.50);
        addInto(buf, darkPlant, sampleRate * 0.033, 1.06);
        addInto(buf, trayDrop2, sampleRate * 0.044, 0.72);
        return finishWoodBuffer(buf, sampleRate, { targetPeak: 0.87, drive: 1.28, lowpassHz: 2080, highpassHz: 85 });
    })();

    // 4A. POSITIVE Castle — King plant + quick felt slide + crisp upbeat Rook lock
    const castlePositive = (() => {
        const buf = new Float32Array(Math.floor(sampleRate * 0.185));
        const king = synthesizeHardwoodMove(sampleRate, { seed: 401, pitchScale: 0.95, weight: 1.10, hardness: 1.0 });
        const slide = synthesizeFeltSlide(sampleRate, { seed: 402, durSec: 0.052, centerHz: 1020 });
        const rook = synthesizeHardwoodMove(sampleRate, { seed: 403, pitchScale: 1.10, weight: 0.98, hardness: 1.10 });
        const lockKnock = synthesizeHollowWoodKnock(sampleRate, 540, { seed: 404, decay: 0.015, hardness: 1.08 });

        addInto(buf, king, 0, 0.92);
        addInto(buf, slide, sampleRate * 0.020, 0.42);
        addInto(buf, rook, sampleRate * 0.068, 1.04);
        addInto(buf, lockKnock, sampleRate * 0.070, 0.30);
        return finishWoodBuffer(buf, sampleRate, { targetPeak: 0.85, drive: 1.22, lowpassHz: 2780, highpassHz: 100 });
    })();

    // 4B. NEGATIVE Castle — Deeper ebony King-then-Rook double placement
    const castleNegative = (() => {
        const buf = new Float32Array(Math.floor(sampleRate * 0.185));
        const king = synthesizeHardwoodMove(sampleRate, { seed: 411, pitchScale: 0.84, weight: 1.14, hardness: 0.90 });
        const slide = synthesizeFeltSlide(sampleRate, { seed: 412, durSec: 0.052, centerHz: 820 });
        const rook = synthesizeHardwoodMove(sampleRate, { seed: 413, pitchScale: 0.92, weight: 1.04, hardness: 0.94 });

        addInto(buf, king, 0, 0.90);
        addInto(buf, slide, sampleRate * 0.022, 0.34);
        addInto(buf, rook, sampleRate * 0.072, 0.96);
        return finishWoodBuffer(buf, sampleRate, { targetPeak: 0.81, drive: 1.22, lowpassHz: 2250, highpassHz: 95 });
    })();

    // 5A. POSITIVE Check — Crisp authoritative wrist-snap placement + bright ascending double rosewood rap
    const checkPositive = (() => {
        const buf = new Float32Array(Math.floor(sampleRate * 0.165));
        const snap = synthesizePieceClack(sampleRate, { seed: 601, pitchScale: 1.12, hardness: 1.20 });
        const plant = synthesizeHardwoodMove(sampleRate, { seed: 602, pitchScale: 1.04, weight: 1.16, hardness: 1.14 });
        const rap1 = synthesizeHollowWoodKnock(sampleRate, 490, { seed: 603, decay: 0.017, hardness: 1.14 });
        const rap2 = synthesizeHollowWoodKnock(sampleRate, 695, { seed: 604, decay: 0.019, hardness: 1.18 });

        addInto(buf, snap, 0, 0.62);
        addInto(buf, plant, sampleRate * 0.004, 1.06);
        addInto(buf, rap1, sampleRate * 0.006, 0.46);
        addInto(buf, rap2, sampleRate * 0.044, 0.56);
        return finishWoodBuffer(buf, sampleRate, { targetPeak: 0.90, drive: 1.30, lowpassHz: 2950, highpassHz: 100 });
    })();

    // 5B. NEGATIVE Check — Urgent double hollow dark-wood warning rap on the board border (370 -> 240 Hz tension drop)
    const checkNegative = (() => {
        const buf = new Float32Array(Math.floor(sampleRate * 0.185));
        const moveHit = synthesizeHardwoodMove(sampleRate, {
            seed: 611, pitchScale: 0.86, weight: 1.16, hardness: 0.96, settle: false
        });
        const warn1 = synthesizeHollowWoodKnock(sampleRate, 375, { seed: 612, decay: 0.020, hardness: 1.02 });
        const warn2 = synthesizeHollowWoodKnock(sampleRate, 242, { seed: 613, decay: 0.026, hardness: 0.94 });
        const lowThud = synthesizeHardwoodMove(sampleRate, {
            seed: 614, pitchScale: 0.75, weight: 1.26, hardness: 0.84, settle: false
        });

        addInto(buf, moveHit, 0, 0.88);
        addInto(buf, warn1, sampleRate * 0.003, 0.62);
        addInto(buf, lowThud, sampleRate * 0.056, 0.78);
        addInto(buf, warn2, sampleRate * 0.056, 0.78);
        return finishWoodBuffer(buf, sampleRate, { targetPeak: 0.90, drive: 1.32, lowpassHz: 2150, highpassHz: 85 });
    })();

    // 6A. POSITIVE Capture + Check
    const captureCheckPositive = (() => {
        const buf = new Float32Array(Math.floor(sampleRate * 0.185));
        addInto(buf, capturePositive, 0, 0.94);
        const rapHi = synthesizeHollowWoodKnock(sampleRate, 475, { seed: 621, decay: 0.018, hardness: 0.96 });
        addInto(buf, rapHi, sampleRate * 0.052, 0.42);
        return finishWoodBuffer(buf, sampleRate, { targetPeak: 0.88, drive: 1.25, lowpassHz: 2320, highpassHz: 80 });
    })();

    // 6B. NEGATIVE Capture + Check
    const captureCheckNegative = (() => {
        const buf = new Float32Array(Math.floor(sampleRate * 0.205));
        addInto(buf, captureNegative, 0, 0.88);
        const warnLo = synthesizeHollowWoodKnock(sampleRate, 228, { seed: 631, decay: 0.028, hardness: 0.92 });
        const darkHit = synthesizeHardwoodMove(sampleRate, { seed: 632, pitchScale: 0.74, weight: 1.28, hardness: 0.82, settle: false });
        addInto(buf, darkHit, sampleRate * 0.064, 0.72);
        addInto(buf, warnLo, sampleRate * 0.064, 0.76);
        return finishWoodBuffer(buf, sampleRate, { targetPeak: 0.92, drive: 1.34, lowpassHz: 2050, highpassHz: 85 });
    })();

    // 7A. POSITIVE Promotion — Quick pawn touch + Swap clack + Crowned Queen authoritative lock ("tik-clack-THOCK!")
    const promotePositive = (() => {
        const buf = new Float32Array(Math.floor(sampleRate * 0.22));
        const pawnTap = synthesizeHardwoodMove(sampleRate, { seed: 501, pitchScale: 1.06, weight: 0.86, settle: false });
        const swapClack = synthesizePieceClack(sampleRate, { seed: 502, pitchScale: 1.16, hardness: 1.15 });
        const queenCrown = synthesizeHardwoodMove(sampleRate, { seed: 503, pitchScale: 0.98, weight: 1.32, hardness: 1.16 });
        const k1 = synthesizeHollowWoodKnock(sampleRate, 440, { seed: 504, decay: 0.017, hardness: 1.08 });
        const k2 = synthesizeHollowWoodKnock(sampleRate, 554, { seed: 505, decay: 0.018, hardness: 1.12 });
        const k3 = synthesizeHollowWoodKnock(sampleRate, 660, { seed: 506, decay: 0.022, hardness: 1.16 });

        addInto(buf, pawnTap, 0, 0.72);
        addInto(buf, k1, sampleRate * 0.004, 0.38);
        addInto(buf, swapClack, sampleRate * 0.048, 0.74);
        addInto(buf, k2, sampleRate * 0.050, 0.44);
        addInto(buf, queenCrown, sampleRate * 0.096, 1.22);
        addInto(buf, k3, sampleRate * 0.098, 0.54);
        return finishWoodBuffer(buf, sampleRate, { targetPeak: 0.91, drive: 1.30, lowpassHz: 2950, highpassHz: 95 });
    })();

    // 7B. NEGATIVE Promotion — Heavy menacing double dark-wood slam
    const promoteNegative = (() => {
        const buf = new Float32Array(Math.floor(sampleRate * 0.22));
        const tap1 = synthesizeHardwoodMove(sampleRate, { seed: 511, pitchScale: 0.88, weight: 1.06, hardness: 0.92, settle: false });
        const heavyQueen = synthesizeHardwoodMove(sampleRate, { seed: 512, pitchScale: 0.74, weight: 1.38, hardness: 0.84 });
        const kHi = synthesizeHollowWoodKnock(sampleRate, 360, { seed: 513, decay: 0.020, hardness: 0.94 });
        const kLo = synthesizeHollowWoodKnock(sampleRate, 225, { seed: 514, decay: 0.028, hardness: 0.86 });

        addInto(buf, tap1, 0, 0.80);
        addInto(buf, kHi, sampleRate * 0.004, 0.46);
        addInto(buf, heavyQueen, sampleRate * 0.072, 1.18);
        addInto(buf, kLo, sampleRate * 0.074, 0.68);
        return finishWoodBuffer(buf, sampleRate, { targetPeak: 0.89, drive: 1.32, lowpassHz: 2050, highpassHz: 85 });
    })();

    // 8. Game Win (Positive) — Checkmate move lock + crisp triumphant rosewood block flourish
    const gameWin = (() => {
        const buf = new Float32Array(Math.floor(sampleRate * 0.34));
        const mateMove = synthesizeHardwoodMove(sampleRate, { seed: 701, pitchScale: 1.0, weight: 1.26, hardness: 1.14 });
        const w1 = synthesizeHollowWoodKnock(sampleRate, 440, { seed: 702, decay: 0.022, hardness: 1.10 });
        const w2 = synthesizeHollowWoodKnock(sampleRate, 587, { seed: 703, decay: 0.024, hardness: 1.14 });
        const w3 = synthesizeHollowWoodKnock(sampleRate, 740, { seed: 704, decay: 0.028, hardness: 1.16 });
        const wHarmony = synthesizeHollowWoodKnock(sampleRate, 494, { seed: 706, decay: 0.024, hardness: 1.08 });
        const crownLock = synthesizeHardwoodMove(sampleRate, { seed: 705, pitchScale: 1.12, weight: 1.08, hardness: 1.12 });

        addInto(buf, mateMove, 0, 1.08);
        addInto(buf, w1, sampleRate * 0.058, 0.52);
        addInto(buf, w2, sampleRate * 0.116, 0.58);
        addInto(buf, crownLock, sampleRate * 0.182, 0.70);
        addInto(buf, wHarmony, sampleRate * 0.184, 0.34);
        addInto(buf, w3, sampleRate * 0.184, 0.66);
        return finishWoodBuffer(buf, sampleRate, { targetPeak: 0.90, drive: 1.28, lowpassHz: 2900, highpassHz: 95 });
    })();

    // 9. Game Loss (Negative) — Heavy checkmate thud + physical wooden Staunton King tipping & bouncing to a halt on the board
    const gameLoss = (() => {
        const buf = new Float32Array(Math.floor(sampleRate * 0.40));
        const finalThud = synthesizeHardwoodMove(sampleRate, { seed: 711, pitchScale: 0.80, weight: 1.30, hardness: 0.88, settle: false });
        // Tipping wooden King decelerating bounce-rattle (authentic physical tabletop foley, dark hollow wood)
        const fall1 = synthesizeHollowWoodKnock(sampleRate, 325, { seed: 712, decay: 0.023, hardness: 0.92 });
        const fallBody = synthesizeHardwoodMove(sampleRate, { seed: 713, pitchScale: 0.74, weight: 1.22, hardness: 0.84, settle: false });
        const bounce2 = synthesizeHollowWoodKnock(sampleRate, 265, { seed: 714, decay: 0.020, hardness: 0.88 });
        const bounce3 = synthesizeHollowWoodKnock(sampleRate, 236, { seed: 715, decay: 0.018, hardness: 0.84 });
        const bounce4 = synthesizeHollowWoodKnock(sampleRate, 218, { seed: 716, decay: 0.016, hardness: 0.80 });
        const bounce5 = synthesizeHollowWoodKnock(sampleRate, 208, { seed: 717, decay: 0.014, hardness: 0.76 });

        addInto(buf, finalThud, 0, 1.02);
        addInto(buf, fallBody, sampleRate * 0.102, 0.74);
        addInto(buf, fall1, sampleRate * 0.103, 0.68);
        addInto(buf, bounce2, sampleRate * 0.174, 0.48);
        addInto(buf, bounce3, sampleRate * 0.222, 0.34);
        addInto(buf, bounce4, sampleRate * 0.256, 0.22);
        addInto(buf, bounce5, sampleRate * 0.280, 0.13);
        return finishWoodBuffer(buf, sampleRate, { targetPeak: 0.88, drive: 1.28, lowpassHz: 2040, highpassHz: 85 });
    })();

    // 10. Game Draw (Neutral) — Two Kings set down calmly side-by-side on the wooden board
    const gameDraw = (() => {
        const buf = new Float32Array(Math.floor(sampleRate * 0.30));
        const piece1 = synthesizeHardwoodMove(sampleRate, { seed: 721, pitchScale: 0.94, weight: 1.04, hardness: 0.96 });
        const piece2 = synthesizeHardwoodMove(sampleRate, { seed: 722, pitchScale: 0.88, weight: 1.06, hardness: 0.94 });
        const restKnock = synthesizeHollowWoodKnock(sampleRate, 340, { seed: 723, decay: 0.020, hardness: 0.92 });

        addInto(buf, piece1, 0, 0.88);
        addInto(buf, piece2, sampleRate * 0.115, 0.86);
        addInto(buf, restKnock, sampleRate * 0.118, 0.34);
        return finishWoodBuffer(buf, sampleRate, { targetPeak: 0.84, drive: 1.24, lowpassHz: 2350, highpassHz: 95 });
    })();

    return {
        move: moveVariants[0],
        move1: moveVariants[1],
        move2: moveVariants[2],
        opponentMove: opponentVariants[0],
        opponentMove1: opponentVariants[1],
        opponentMove2: opponentVariants[2],
        capture: capturePositive,
        capturePositive,
        capturePositive1: capturePositiveVariants[1],
        capturePositive2: capturePositiveVariants[2],
        capturePositiveHeavy,
        captureNegative,
        castle: castlePositive,
        castlePositive,
        castleNegative,
        promote: promotePositive,
        promotePositive,
        promoteNegative,
        check: checkPositive,
        checkPositive,
        checkNegative,
        captureCheck: captureCheckPositive,
        captureCheckPositive,
        captureCheckNegative,
        gameWin,
        gameLoss,
        gameDraw
    };
}

const VARIANT_POOLS = Object.freeze({
    move: ['move', 'move1', 'move2'],
    opponentMove: ['opponentMove', 'opponentMove1', 'opponentMove2'],
    capturePositive: ['capturePositive', 'capturePositive1', 'capturePositive2']
});

class LocalPlaySoundEngine {
    constructor() {
        this.ctx = null;
        this.masterGain = null;
        this.buffers = null;
        this.activeSources = new Set();
        this.lastVariantIdx = { move: -1, opponentMove: -1, capturePositive: -1 };
    }

    ensureContext() {
        if(this.ctx && this.ctx.state !== 'closed') return this.ctx;
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if(!AudioCtx) return null;

        try {
            const ctx = new AudioCtx();
            const master = ctx.createGain();
            master.gain.value = 0.92;

            if(typeof ctx.createDynamicsCompressor === 'function') {
                const limiter = ctx.createDynamicsCompressor();
                limiter.threshold.value = -2.5;
                limiter.knee.value = 5;
                limiter.ratio.value = 10;
                limiter.attack.value = 0.0015;
                limiter.release.value = 0.07;
                master.connect(limiter);
                limiter.connect(ctx.destination);
            } else {
                master.connect(ctx.destination);
            }

            const pcmMap = buildSoundBuffersPCM(ctx.sampleRate || SAMPLE_RATE_FALLBACK);
            const buffers = {};
            for(const [name, samples] of Object.entries(pcmMap)) {
                const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate || SAMPLE_RATE_FALLBACK);
                buffer.copyToChannel(samples, 0);
                buffers[name] = buffer;
            }

            this.ctx = ctx;
            this.masterGain = master;
            this.buffers = buffers;
            return ctx;
        } catch(error) {
            console.warn('[LocalPlaySound] Web Audio unavailable:', error);
            return null;
        }
    }

    unlock() {
        const ctx = this.ensureContext();
        if(!ctx) return;
        if(ctx.state === 'suspended') {
            ctx.resume().catch(() => {});
        }
    }

    stopAll() {
        for(const src of this.activeSources) {
            try { src.stop(); } catch {}
            try { src.disconnect(); } catch {}
        }
        this.activeSources.clear();
    }

    pickBufferName(name) {
        const pool = VARIANT_POOLS[name];
        if(!pool) return name;
        let idx = Math.floor(Math.random() * pool.length);
        if(pool.length > 1 && idx === this.lastVariantIdx[name]) {
            idx = (idx + 1) % pool.length;
        }
        this.lastVariantIdx[name] = idx;
        return pool[idx];
    }

    play(name, { varyPitch = false } = {}) {
        const ctx = this.ensureContext();
        const resolvedName = this.pickBufferName(name);
        const buffer = this.buffers?.[resolvedName] || this.buffers?.[name];
        if(!ctx || !buffer || !this.masterGain) return;

        const trigger = () => {
            if(!this.ctx || this.ctx.state !== 'running') return;
            try {
                const source = this.ctx.createBufferSource();
                source.buffer = buffer;
                if(varyPitch) {
                    source.playbackRate.value = 0.97 + Math.random() * 0.03;
                }
                source.connect(this.masterGain);
                this.activeSources.add(source);
                source.onended = () => {
                    this.activeSources.delete(source);
                    try { source.disconnect(); } catch {}
                };
                source.start(0);
            } catch(error) {
                console.warn('[LocalPlaySound] Playback failed:', error);
            }
        };

        if(ctx.state === 'running') {
            trigger();
        } else if(ctx.state === 'suspended') {
            ctx.resume().then(trigger).catch(() => {});
        }
    }

    playForMove(chess, move, { isHumanMove = true, humanColor = 'w' } = {}) {
        if(!chess || !move) return;

        const forHuman = move.color ? move.color === humanColor : Boolean(isHumanMove);

        if(chess.game_over()) {
            if(chess.in_checkmate()) {
                const winner = chess.turn() === 'w' ? 'b' : 'w';
                this.play(winner === humanColor ? 'gameWin' : 'gameLoss');
            } else {
                this.play('gameDraw');
            }
            return;
        }

        const flags = String(move.flags || '');
        const capturedPiece = String(move.captured || '').toLowerCase();
        const isCapture = Boolean(capturedPiece) || flags.includes('c') || flags.includes('e');
        const isHeavyCapture = capturedPiece === 'q' || capturedPiece === 'r';
        const isCastle = flags.includes('k') || flags.includes('q');
        const isPromotion = Boolean(move.promotion) || flags.includes('p');
        const isCheck = chess.in_check();

        if(isCheck) {
            if(isCapture) {
                this.play(forHuman ? 'captureCheckPositive' : 'captureCheckNegative');
            } else {
                this.play(forHuman ? 'checkPositive' : 'checkNegative');
            }
            return;
        }
        if(isPromotion) {
            this.play(forHuman ? 'promotePositive' : 'promoteNegative');
            return;
        }
        if(isCastle) {
            this.play(forHuman ? 'castlePositive' : 'castleNegative');
            return;
        }
        if(isCapture) {
            const capKey = forHuman
                ? (isHeavyCapture ? 'capturePositiveHeavy' : 'capturePositive')
                : 'captureNegative';
            this.play(capKey, { varyPitch: true });
            return;
        }
        this.play(forHuman ? 'move' : 'opponentMove', { varyPitch: true });
    }
}

export const localPlaySounds = new LocalPlaySoundEngine();
