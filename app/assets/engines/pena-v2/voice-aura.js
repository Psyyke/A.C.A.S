// Unique monochrome audio-reactive energy field: Acoustic Silk & Caustic Filament.
// Zero ctx.filter blur, capped internal resolution, 0% idle CPU/GPU (stops rAF completely when quiet).

const SAMPLES = 34;
const BANDS = 10;
// Organic asymmetric fold: vocal fundamentals anchor the center, upper formants/consonants animate the wings.
const BAND_FOLD = [9, 7, 5, 3, 1, 0, 2, 4, 6, 8];

export function mountVoiceAura(container, { theme = 'dark', height = 34 } = {}) {
    if(!container || typeof document === 'undefined') {
        return {
            attachSpeech() {},
            wake() {},
            setListening() {},
            pulseCommand() {},
            destroy() {}
        };
    }

    const canvas = document.createElement('canvas');
    canvas.className = 'pena-voice-aura';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = [
        'position:absolute',
        'left:0',
        'right:0',
        'bottom:0',
        'width:100%',
        `height:${height}px`,
        'pointer-events:none',
        'z-index:2',
        'display:block',
        'background:transparent'
    ].join(';');
    container.appendChild(canvas);

    const ctx = canvas.getContext('2d', { alpha: true });
    const reducedMotion = typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : { matches: false };

    let speechRef = null;
    let listening = false;
    let getMicLevel = null;
    let getMicSpectrum = null;
    let destroyed = false;
    let rafId = 0;
    let idleTimer = 0;
    let lastTs = 0;
    let phase = 0;
    let width = 320;
    let canvasHeight = height;

    // Smoothed audio state (zero per-frame allocations)
    let smLow = 0;
    let smMid = 0;
    let smHigh = 0;
    let smRms = 0;
    const smSpec = new Float32Array(BANDS);
    const targetSpec = new Float32Array(BANDS);
    const foldedSpec = new Float32Array(BANDS);
    let visibility = 0;
    let lastSpokeTs = 0;
    let commandFlare = 0;
    let extPulse = 0;
    let extPulseAt = 0;

    // Pre-allocated point arrays for ribbons & filament
    const ribbonA = new Float32Array(SAMPLES + 1);
    const ribbonB = new Float32Array(SAMPLES + 1);
    const crestY = new Float32Array(SAMPLES + 1);
    const edgeEnv = new Float32Array(SAMPLES + 1);
    for(let i = 0; i <= SAMPLES; i++) {
        const u = i / SAMPLES;
        edgeEnv[i] = Math.pow(Math.sin(Math.PI * u), 1.35);
    }

    const resolveDark = () => {
        if(theme === 'dark') return true;
        if(theme === 'light') return false;
        return document.documentElement?.dataset?.siteTheme === 'dark';
    };

    const syncSize = () => {
        const rect = container.getBoundingClientRect();
        const cssW = Math.max(120, rect.width || 320);
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        const targetW = Math.min(360, Math.max(160, Math.round(cssW * dpr)));
        const targetH = Math.max(40, Math.round(height * dpr));
        if(canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
        }
        width = targetW;
        canvasHeight = targetH;
    };

    syncSize();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(syncSize) : null;
    ro?.observe(container);

    const sampleInput = nowMs => {
        const bands = speechRef?.getAudioBands?.();
        const speaking = Boolean(bands?.active);
        let targetLow = 0;
        let targetMid = 0;
        let targetHigh = 0;
        let targetRms = 0;
        targetSpec.fill(0);

        if(speaking) {
            targetLow = bands.low;
            targetMid = bands.mid;
            targetHigh = bands.high;
            targetRms = bands.rms;
            if(bands.spectrum && bands.spectrum.length >= BANDS) {
                for(let b = 0; b < BANDS; b++) {
                    targetSpec[b] = Math.max(0, Math.min(1, Number(bands.spectrum[b]) || 0));
                }
            } else {
                for(let b = 0; b < BANDS; b++) {
                    const mix = b < 3 ? targetLow : (b < 7 ? targetMid : targetHigh);
                    targetSpec[b] = mix;
                }
            }
        } else if(extPulse > 0.005) {
            const env = extPulse * Math.exp(-Math.max(0, nowMs - extPulseAt) / 280);
            if(env > 0.008) {
                const t = nowMs * 0.0085;
                targetLow = Math.min(1, env * (0.72 + 0.28 * Math.sin(t)));
                targetMid = Math.min(1, env * (0.68 + 0.32 * Math.sin(t * 1.63 + 1.1)));
                targetHigh = Math.min(1, env * (0.55 + 0.45 * Math.sin(t * 2.41 + 2.2)));
                targetRms = Math.min(1, env * 0.82);
                for(let b = 0; b < BANDS; b++) {
                    const mod = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * (0.9 + b * 0.27) + b * 1.13));
                    targetSpec[b] = Math.min(1, env * mod * (1 - b * 0.05));
                }
            } else {
                extPulse = 0;
            }
        }

        const micLvl = (listening && !speaking && typeof getMicLevel === 'function')
            ? Math.max(0, Math.min(1, Number(getMicLevel()) || 0))
            : 0;

        const isMicMode = !speaking && extPulse <= 0.008 && listening;
        if(isMicMode) {
            const breath = 0.05 + 0.03 * (0.5 + 0.5 * Math.sin(nowMs * 0.0021));
            const lvl = Math.max(breath, micLvl);
            const micSpec = typeof getMicSpectrum === 'function' ? getMicSpectrum() : null;
            if(micSpec && micSpec.length >= BANDS) {
                for(let b = 0; b < BANDS; b++) {
                    const v = Math.max(0, Math.min(1, Number(micSpec[b]) || 0));
                    const idleWave = breath * (0.72 + 0.28 * Math.sin(nowMs * 0.0018 + b * 0.72));
                    targetSpec[b] = Math.max(idleWave, v);
                }
            } else {
                for(let b = 0; b < BANDS; b++) {
                    targetSpec[b] = lvl * (0.72 + 0.28 * Math.sin(nowMs * 0.003 + b * 0.8));
                }
            }
            targetLow = lvl * 0.85;
            targetMid = micLvl * 0.95 + breath * 0.5;
            targetHigh = micLvl * 0.72;
            targetRms = lvl;
        }

        return { speaking: speaking || extPulse > 0.008, isMicMode, targetLow, targetMid, targetHigh, targetRms };
    };

    const drawRibbon = (yArr, isDark, alphaTop, alphaMid) => {
        if(!ctx) return;
        const stepX = width / SAMPLES;
        ctx.save();
        ctx.globalCompositeOperation = 'source-over';
        ctx.beginPath();
        ctx.moveTo(0, canvasHeight);
        ctx.lineTo(0, yArr[0]);
        for(let i = 1; i < SAMPLES; i++) {
            const xPrev = (i - 1) * stepX;
            const xCurr = i * stepX;
            const mx = (xPrev + xCurr) * 0.5;
            const my = (yArr[i - 1] + yArr[i]) * 0.5;
            ctx.quadraticCurveTo(xPrev, yArr[i - 1], mx, my);
        }
        ctx.lineTo(width, yArr[SAMPLES]);
        ctx.lineTo(width, canvasHeight);
        ctx.closePath();

        const grad = ctx.createLinearGradient(0, canvasHeight * 0.14, 0, canvasHeight);
        const rgb = isDark ? '240, 245, 248' : '33, 58, 67';
        grad.addColorStop(0, `rgba(${rgb}, ${alphaTop.toFixed(3)})`);
        grad.addColorStop(0.45, `rgba(${rgb}, ${alphaMid.toFixed(3)})`);
        grad.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.restore();
    };

    const sampleBand = (arr, pos) => {
        const clamped = Math.max(0, Math.min(BANDS - 1, pos));
        const i0 = Math.floor(clamped);
        const i1 = Math.min(BANDS - 1, i0 + 1);
        const frac = clamped - i0;
        const t = 0.5 - 0.5 * Math.cos(frac * Math.PI);
        return arr[i0] + (arr[i1] - arr[i0]) * t;
    };

    const frame = ts => {
        rafId = 0;
        if(destroyed || !ctx) return;
        const dt = lastTs ? Math.min(0.05, Math.max(0.008, (ts - lastTs) / 1000)) : 0.016;
        lastTs = ts;

        const { speaking, isMicMode, targetLow, targetMid, targetHigh, targetRms } = sampleInput(ts);
        if(speaking) lastSpokeTs = ts;
        const inSpeechHold = !speaking && !listening && lastSpokeTs > 0 && (ts - lastSpokeTs) < 420;
        const targetVis = (speaking || listening || inSpeechHold || commandFlare > 0.02) ? 1 : 0;

        // Frame-rate independent exponential smoothing (identical feel across 60Hz-240Hz displays).
        // Uses a slower release tau during inter-sentence pauses and end-of-speech fade-out.
        const atk = 1 - Math.exp(-dt / 0.048);
        const rel = 1 - Math.exp(-dt / ((speaking || isMicMode) ? 0.16 : 0.34));
        const holdFloor = inSpeechHold ? 0.05 : 0;
        const effLow = Math.max(targetLow, holdFloor);
        const effMid = Math.max(targetMid, holdFloor * 0.9);
        const effHigh = Math.max(targetHigh, holdFloor * 0.6);
        const effRms = Math.max(targetRms, holdFloor);
        smLow += (effLow - smLow) * (effLow > smLow ? atk : rel);
        smMid += (effMid - smMid) * (effMid > smMid ? atk : rel);
        smHigh += (effHigh - smHigh) * (effHigh > smHigh ? atk : rel);
        smRms += (effRms - smRms) * (effRms > smRms ? atk : rel);
        for(let b = 0; b < BANDS; b++) {
            const tv = Math.max(targetSpec[b], holdFloor * (0.72 + 0.28 * Math.sin(ts * 0.002 + b * 0.72)));
            const sv = smSpec[b];
            smSpec[b] = sv + (tv - sv) * (tv > sv ? atk : rel);
        }
        const visRate = 1 - Math.exp(-dt / (targetVis > visibility ? 0.11 : 0.24));
        visibility += (targetVis - visibility) * visRate;
        commandFlare *= Math.pow(0.06, dt);
        if(commandFlare < 0.004) commandFlare = 0;

        ctx.clearRect(0, 0, width, canvasHeight);

        if(visibility < 0.008 && targetVis === 0) {
            visibility = 0;
            lastSpokeTs = 0;
            smLow = smMid = smHigh = smRms = 0;
            smSpec.fill(0);
            lastTs = 0;
            scheduleIdleCheck();
            return;
        }

        const isDark = resolveDark();
        const rgb = isDark ? '240, 245, 248' : '33, 58, 67';
        const baseY = canvasHeight - 1;
        const vis = Math.min(1, visibility);
        const cmdSwell = commandFlare * 0.12;

        if(reducedMotion.matches) {
            const h = (0.14 + 0.28 * smRms + cmdSwell) * vis;
            const mist = ctx.createLinearGradient(0, canvasHeight * (1 - Math.max(0.2, h * 1.4)), 0, canvasHeight);
            mist.addColorStop(0, `rgba(${rgb}, 0)`);
            const rmAlpha = Math.min(isDark ? 0.11 : 0.09, (isDark ? 0.045 : 0.035) + smRms * (isDark ? 0.065 : 0.055) + cmdSwell * 0.35) * vis;
            mist.addColorStop(1, `rgba(${rgb}, ${rmAlpha.toFixed(3)})`);
            ctx.fillStyle = mist;
            ctx.fillRect(0, 0, width, canvasHeight);
            rafId = requestAnimationFrame(frame);
            return;
        }

        phase += dt * (isMicMode ? (0.85 + smMid * 1.4) : (1.25 + smMid * 1.6));

        // 1. Subtle horizon mist anchored to bottom edge (blur-like softness)
        const mistAlpha = Math.min(
            isDark ? 0.11 : 0.09,
            (isDark ? 0.04 : 0.032) + smRms * (isDark ? 0.065 : 0.052) + cmdSwell * 0.32
        ) * vis;
        const mistTop = canvasHeight * Math.max(0.18, 0.72 - smRms * 0.38 - cmdSwell);
        const mistGrad = ctx.createLinearGradient(0, mistTop, 0, canvasHeight);
        mistGrad.addColorStop(0, `rgba(${rgb}, 0)`);
        mistGrad.addColorStop(0.55, `rgba(${rgb}, ${(mistAlpha * 0.42).toFixed(3)})`);
        mistGrad.addColorStop(1, `rgba(${rgb}, ${mistAlpha.toFixed(3)})`);
        ctx.fillStyle = mistGrad;
        ctx.fillRect(0, mistTop, width, canvasHeight - mistTop);

        // 2. Sculpt two overlapping silk ribbons directly from the 10 live voice frequency bands
        for(let b = 0; b < BANDS; b++) {
            foldedSpec[b] = smSpec[BAND_FOLD[b]];
        }
        const ampScale = canvasHeight * 0.80;
        const liftBase = (isMicMode ? 0.055 : 0.065) + smRms * 0.09 + cmdSwell;
        const driftA = Math.sin(phase * 0.55) * 0.28;
        const driftB = Math.cos(phase * 0.42) * 0.36;

        for(let i = 0; i <= SAMPLES; i++) {
            const u = i / SAMPLES;
            const env = edgeEnv[i];
            const posA = u * (BANDS - 1) + driftA;
            const posB = (1 - u) * (BANDS - 1) + driftB;

            const bandA = sampleBand(foldedSpec, posA);
            const bandB = sampleBand(foldedSpec, posB);
            const ripple = 0.025 * Math.sin(u * Math.PI * 5.0 + phase * 1.1) * (0.25 + smMid);

            const hA = Math.max(0.015, liftBase + bandA * 0.68 + ripple) * env;
            const hB = Math.max(0.015, liftBase * 0.82 + bandB * 0.58 - ripple * 0.8) * env;

            ribbonA[i] = baseY - Math.min(canvasHeight - 3, hA * ampScale);
            ribbonB[i] = baseY - Math.min(canvasHeight - 2, hB * ampScale);
            crestY[i] = Math.min(ribbonA[i], ribbonB[i]);
        }

        const topAlphaA = Math.min(isDark ? 0.13 : 0.10, (isDark ? 0.055 : 0.042) + smRms * (isDark ? 0.072 : 0.055) + cmdSwell * 0.35) * vis;
        const midAlphaA = topAlphaA * 0.42;
        const topAlphaB = Math.min(isDark ? 0.10 : 0.08, (isDark ? 0.042 : 0.032) + smMid * (isDark ? 0.056 : 0.046) + cmdSwell * 0.28) * vis;
        const midAlphaB = topAlphaB * 0.40;
        drawRibbon(ribbonA, isDark, topAlphaA, midAlphaA);
        drawRibbon(ribbonB, isDark, topAlphaB, midAlphaB);

        // 3. Delicate hairline crest tracing the live spectral contour
        const stepX = width / SAMPLES;
        ctx.save();
        ctx.globalCompositeOperation = 'source-over';
        ctx.beginPath();
        ctx.moveTo(0, crestY[0]);
        for(let i = 1; i < SAMPLES; i++) {
            const xPrev = (i - 1) * stepX;
            const xCurr = i * stepX;
            const mx = (xPrev + xCurr) * 0.5;
            const my = (crestY[i - 1] + crestY[i]) * 0.5;
            ctx.quadraticCurveTo(xPrev, crestY[i - 1], mx, my);
        }
        ctx.lineTo(width, crestY[SAMPLES]);
        const lineAlpha = Math.min(0.20, (0.06 + smRms * 0.11 + smHigh * 0.04 + cmdSwell * 0.25)) * vis;
        const lineGrad = ctx.createLinearGradient(0, 0, width, 0);
        lineGrad.addColorStop(0, `rgba(${rgb}, 0)`);
        lineGrad.addColorStop(0.18, `rgba(${rgb}, ${(lineAlpha * 0.82).toFixed(3)})`);
        lineGrad.addColorStop(0.5, `rgba(${rgb}, ${lineAlpha.toFixed(3)})`);
        lineGrad.addColorStop(0.82, `rgba(${rgb}, ${(lineAlpha * 0.82).toFixed(3)})`);
        lineGrad.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.strokeStyle = lineGrad;
        ctx.lineWidth = 0.9;
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.restore();

        rafId = requestAnimationFrame(frame);
    };

    const startLoop = () => {
        if(destroyed || rafId) return;
        if(idleTimer) {
            clearTimeout(idleTimer);
            idleTimer = 0;
        }
        rafId = requestAnimationFrame(frame);
    };

    const scheduleIdleCheck = () => {
        if(destroyed || idleTimer || rafId) return;
        if(!listening && !speechRef) return;
        idleTimer = window.setTimeout(() => {
            idleTimer = 0;
            if(destroyed) return;
            if(listening || speechRef?.isSpeaking?.() || extPulse > 0.01 || commandFlare > 0.02) {
                startLoop();
            } else {
                scheduleIdleCheck();
            }
        }, 220);
    };

    return {
        attachSpeech(speech) {
            speechRef = speech || null;
            if(speechRef?.isSpeaking?.()) startLoop();
            else scheduleIdleCheck();
        },
        wake({ pulse = 0 } = {}) {
            if(pulse > 0) {
                extPulse = Math.max(extPulse, Math.min(1, pulse));
                extPulseAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
            }
            startLoop();
        },
        setListening(active, micLevelFn = null, micSpectrumFn = null) {
            listening = Boolean(active);
            getMicLevel = typeof micLevelFn === 'function' ? micLevelFn : null;
            getMicSpectrum = typeof micSpectrumFn === 'function' ? micSpectrumFn : null;
            if(listening) startLoop();
            else scheduleIdleCheck();
        },
        pulseCommand() {
            commandFlare = 1;
            startLoop();
        },
        destroy() {
            destroyed = true;
            if(rafId) cancelAnimationFrame(rafId);
            if(idleTimer) clearTimeout(idleTimer);
            rafId = 0;
            idleTimer = 0;
            ro?.disconnect();
            canvas.remove();
        }
    };
}
