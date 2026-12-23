// Live Elo Calibration & Adaptive Coaching Vocabulary (`elo-calibration.js`)
// Estimates the player's effective strength dynamically from:
//   1. Explicit numeric `playerElo` or `skillLevel` / `eloBand` preference
//   2. Live in-game accuracy (win-probability loss + blunder rate over `gameHistory`)
//   3. Cross-game rolling EMA stats stored in `localStorage` (`penaEloCalibrationV1`)
//   4. Optional EloEye warm-start prior (`sessionStorage.acasEloResult` / `localStorage.acasEloCheckpoint`)
// Uses Bayesian shrinkage so a single lucky or sloppy move never whipsaws Pena's coaching level.

import { computeWinProbLoss } from './board-analysis.js';

export const ELO_CALIBRATION_STORAGE_KEY = 'penaEloCalibrationV1';
const ELOEYE_RESULT_KEY = 'acasEloResult';
const ELOEYE_CHECKPOINT_KEY = 'acasEloCheckpoint';

const LABEL_WP_LOSS = Object.freeze({
    catastrophic: 22,
    blunder: 15,
    mistake: 8,
    inaccuracy: 4.5,
    good: 1.8,
    best: 0.4,
    excellent: 0.8,
    great: 0.6,
    book: 1.0,
    brilliant: 0.2
});

const ELO_CURVE_POINTS = Object.freeze([
    [2.0, 2050],
    [3.0, 1820],
    [4.5, 1600],
    [6.5, 1350],
    [9.0, 1100],
    [13.0, 880],
    [18.0, 750]
]);

function clampElo(elo) {
    return Math.max(700, Math.min(2250, Math.round(elo)));
}

export function bandFromElo(elo) {
    const n = Number(elo);
    if (!Number.isFinite(n)) return 'INTERMEDIATE';
    if (n < 1150) return 'CLUB';
    if (n > 1650) return 'ADVANCED';
    return 'INTERMEDIATE';
}

export function eloBandToLegacyRange(eloBand) {
    const raw = String(eloBand || '').trim().toUpperCase();
    if (raw === 'CLUB' || raw === '0-600' || raw === '600-1000') return '600-1000';
    if (raw === 'ADVANCED' || raw === '1600-2000' || raw === '1800+' || raw === '2000+') return '1600-2000';
    return '1000-1300';
}

function explicitBandToCalibration(rawVal) {
    const raw = String(rawVal || '').trim().toUpperCase();
    if (!raw || raw === 'AUTO') return null;
    if (raw === 'CLUB' || raw === '0-600' || raw === '600-1000' || raw === 'BEGINNER') {
        return { elo: 1000, eloBand: 'CLUB' };
    }
    if (raw === 'ADVANCED' || raw === '1600-2000' || raw === '1800+' || raw === '2000+' || raw === 'STRONG') {
        return { elo: 1850, eloBand: 'ADVANCED' };
    }
    if (raw === 'INTERMEDIATE' || raw === '1000-1300' || raw === '1300-1600') {
        return { elo: 1450, eloBand: 'INTERMEDIATE' };
    }
    return null;
}

function explicitSkillToCalibration(rawSkill) {
    const s = String(rawSkill || '').trim().toLowerCase();
    if (!s || s === 'auto') return null;
    if (s === 'club' || s === 'beginner') return { elo: 950, eloBand: 'CLUB' };
    if (s === 'intermediate') return { elo: 1450, eloBand: 'INTERMEDIATE' };
    if (s === 'advanced') return { elo: 1900, eloBand: 'ADVANCED' };
    return null;
}

/**
 * Smooth monotonic mapping from win-probability loss & blunder/clean rates to an effective Elo.
 */
export function estimateEloFromMoveStats({ avgWpLoss, blunderRate = 0, cleanRate = 0, count = 0 } = {}) {
    if (!Number.isFinite(avgWpLoss) || avgWpLoss < 0) return 1500;
    let base;
    if (avgWpLoss <= ELO_CURVE_POINTS[0][0]) {
        base = ELO_CURVE_POINTS[0][1];
    } else if (avgWpLoss >= ELO_CURVE_POINTS[ELO_CURVE_POINTS.length - 1][0]) {
        base = ELO_CURVE_POINTS[ELO_CURVE_POINTS.length - 1][1];
    } else {
        base = 1500;
        for (let i = 0; i < ELO_CURVE_POINTS.length - 1; i++) {
            const [x0, y0] = ELO_CURVE_POINTS[i];
            const [x1, y1] = ELO_CURVE_POINTS[i + 1];
            if (avgWpLoss >= x0 && avgWpLoss <= x1) {
                const t = (avgWpLoss - x0) / (x1 - x0);
                base = y0 + t * (y1 - y0);
                break;
            }
        }
    }
    const bAdj = -280 * Math.max(0, (Number(blunderRate) || 0) - 0.08);
    const cAdj = 90 * Math.max(0, (Number(cleanRate) || 0) - 0.65);
    const weightGuard = count > 0 && count < 3 ? 0.6 : 1;
    return clampElo(base + (bAdj + cAdj) * weightGuard);
}

function wpLossFromEntry(entry, prevEntry) {
    if (Number.isFinite(entry?.wpLoss) && entry.wpLoss >= 0) return Number(entry.wpLoss);
    if (Number.isFinite(entry?.evalCp) && Number.isFinite(prevEntry?.evalCp)) {
        return computeWinProbLoss(prevEntry.evalCp, entry.evalCp).wpLoss;
    }
    const lbl = String(entry?.label || '').trim().toLowerCase();
    if (lbl && LABEL_WP_LOSS[lbl] !== undefined) return LABEL_WP_LOSS[lbl];
    return null;
}

/**
 * Summarizes player accuracy over `gameHistory` entries (supporting `wpLoss`, `evalCp`, or grade `label`).
 */
export function summarizeGameAccuracy(gameHistory = [], playerColor = 'w') {
    if (!Array.isArray(gameHistory) || !gameHistory.length) {
        return { count: 0, avgWpLoss: null, blunderRate: 0, cleanRate: 0, liveElo: null };
    }
    const me = playerColor === 'b' ? 'b' : 'w';
    let sumLoss = 0;
    let blunders = 0;
    let clean = 0;
    let count = 0;

    for (let i = 0; i < gameHistory.length; i++) {
        const entry = gameHistory[i];
        if (entry?.color !== me) continue;
        const prev = i > 0 ? gameHistory[i - 1] : null;
        const loss = wpLossFromEntry(entry, prev);
        if (!Number.isFinite(loss)) continue;
        const clamped = Math.max(0, Math.min(100, loss));
        sumLoss += clamped;
        if (clamped >= 12) blunders++;
        if (clamped <= 3.0) clean++;
        count++;
    }

    if (count === 0) {
        return { count: 0, avgWpLoss: null, blunderRate: 0, cleanRate: 0, liveElo: null };
    }
    const avgWpLoss = sumLoss / count;
    const blunderRate = blunders / count;
    const cleanRate = clean / count;
    const liveElo = estimateEloFromMoveStats({ avgWpLoss, blunderRate, cleanRate, count });
    return { count, avgWpLoss, blunderRate, cleanRate, liveElo };
}

/**
 * Reads an optional EloEye warm-start rating from browser storage. Safe in Node and restricted sandboxes.
 */
export function readEloEyePrior() {
    const parseCandidate = val => {
        const n = Number(val);
        if (!Number.isFinite(n) || n < 600 || n > 2600) return null;
        return Math.round(n);
    };
    try {
        if (typeof globalThis.sessionStorage !== 'undefined') {
            const rawRes = globalThis.sessionStorage.getItem(ELOEYE_RESULT_KEY);
            if (rawRes) {
                const parsed = JSON.parse(rawRes);
                const r = parseCandidate(parsed?.estimate?.rating ?? parsed?.estimate?.elo);
                if (r !== null) return r;
            }
        }
    } catch {}
    try {
        if (typeof globalThis.localStorage !== 'undefined') {
            const rawCp = globalThis.localStorage.getItem(ELOEYE_CHECKPOINT_KEY);
            if (rawCp) {
                const parsed = JSON.parse(rawCp);
                const hist = Array.isArray(parsed?.rangeHistory) ? parsed.rangeHistory : [];
                const last = hist.length ? hist[hist.length - 1] : null;
                const r = parseCandidate(last?.estimate ?? last?.rating ?? parsed?.estimate?.rating);
                if (r !== null) return r;
            }
        }
    } catch {}
    return null;
}

/**
 * Computes the calibrated Elo and band (`CLUB` / `INTERMEDIATE` / `ADVANCED`).
 */
export function estimateLiveElo({
    playerElo = null,
    eloBand = null,
    skillLevel = null,
    gameHistory = [],
    playerColor = 'w',
    priorElo = null,
    priorSource = null,
    priorWeight = 4,
    minLiveMoves = 4
} = {}) {
    if (playerElo !== null && playerElo !== undefined && playerElo !== '' && Number.isFinite(Number(playerElo)) && Number(playerElo) > 0) {
        const elo = clampElo(Number(playerElo));
        return { elo, eloBand: bandFromElo(elo), source: 'explicit-elo', sampleMoves: 0 };
    }
    const skillCal = explicitSkillToCalibration(skillLevel);
    if (skillCal) {
        return { ...skillCal, source: 'skill-setting', sampleMoves: 0 };
    }
    const bandCal = explicitBandToCalibration(eloBand);
    if (bandCal) {
        return { ...bandCal, source: 'explicit-band', sampleMoves: 0 };
    }

    const acc = summarizeGameAccuracy(gameHistory, playerColor);
    const hasExplicitPrior = Number.isFinite(Number(priorElo)) && Number(priorElo) > 0;
    const eyePrior = hasExplicitPrior ? null : readEloEyePrior();
    const resolvedPrior = hasExplicitPrior ? clampElo(Number(priorElo)) : (eyePrior !== null ? clampElo(eyePrior) : null);

    if (acc.count >= minLiveMoves && Number.isFinite(acc.liveElo)) {
        const basePrior = resolvedPrior !== null ? resolvedPrior : 1480;
        const wLive = Math.min(18, acc.count);
        const wPrior = hasExplicitPrior ? Math.max(0.5, Number(priorWeight) || 4) : (eyePrior !== null ? 3.5 : 3.5);
        const blended = clampElo((wPrior * basePrior + wLive * acc.liveElo) / (wPrior + wLive));
        return {
            elo: blended,
            eloBand: bandFromElo(blended),
            source: 'live-accuracy',
            sampleMoves: acc.count,
            avgWpLoss: Number(acc.avgWpLoss.toFixed(2))
        };
    }

    if (resolvedPrior !== null) {
        return {
            elo: resolvedPrior,
            eloBand: bandFromElo(resolvedPrior),
            source: priorSource || (hasExplicitPrior ? 'prior' : 'eloeye-prior'),
            sampleMoves: acc.count
        };
    }

    return { elo: 1500, eloBand: 'INTERMEDIATE', source: 'default', sampleMoves: acc.count };
}

function defaultCalibState() {
    return {
        emaWpLoss: null,
        emaBlunderRate: null,
        emaCleanRate: null,
        totalMoves: 0,
        gamesRecorded: 0,
        updatedAt: 0
    };
}

function readStoredCalibration(storageKey) {
    try {
        if (typeof globalThis.localStorage === 'undefined') return defaultCalibState();
        const raw = globalThis.localStorage.getItem(storageKey);
        if (!raw) return defaultCalibState();
        const d = JSON.parse(raw);
        if (!d || typeof d !== 'object') return defaultCalibState();
        return {
            emaWpLoss: Number.isFinite(d.emaWpLoss) ? Math.max(0, Math.min(100, d.emaWpLoss)) : null,
            emaBlunderRate: Number.isFinite(d.emaBlunderRate) ? Math.max(0, Math.min(1, d.emaBlunderRate)) : null,
            emaCleanRate: Number.isFinite(d.emaCleanRate) ? Math.max(0, Math.min(1, d.emaCleanRate)) : null,
            totalMoves: Number.isInteger(d.totalMoves) && d.totalMoves >= 0 ? d.totalMoves : 0,
            gamesRecorded: Number.isInteger(d.gamesRecorded) && d.gamesRecorded >= 0 ? d.gamesRecorded : 0,
            updatedAt: Number.isFinite(d.updatedAt) ? d.updatedAt : 0
        };
    } catch {
        return defaultCalibState();
    }
}

/**
 * Persistent cross-game rolling EMA Elo calibrator for Pena in /app/ and /coach/.
 */
export class LiveEloCalibrator {
    constructor({ storageKey = ELO_CALIBRATION_STORAGE_KEY } = {}) {
        this.storageKey = storageKey;
        this.state = readStoredCalibration(storageKey);
        this.recordedGameKeys = new Set();
    }

    save() {
        try {
            if (typeof globalThis.localStorage === 'undefined') return;
            this.state.updatedAt = Date.now();
            globalThis.localStorage.setItem(this.storageKey, JSON.stringify(this.state));
        } catch {}
    }

    reset() {
        this.state = defaultCalibState();
        this.recordedGameKeys.clear();
        try {
            if (typeof globalThis.localStorage !== 'undefined') {
                globalThis.localStorage.removeItem(this.storageKey);
            }
        } catch {}
    }

    recordMove({ wpLoss = null, evalBefore = null, evalAfter = null, label = '' } = {}) {
        let loss = null;
        if (Number.isFinite(wpLoss) && wpLoss >= 0) {
            loss = Number(wpLoss);
        } else if (Number.isFinite(evalBefore) && Number.isFinite(evalAfter)) {
            loss = computeWinProbLoss(evalBefore, evalAfter).wpLoss;
        } else {
            const lbl = String(label || '').trim().toLowerCase();
            if (lbl && LABEL_WP_LOSS[lbl] !== undefined) loss = LABEL_WP_LOSS[lbl];
        }
        if (!Number.isFinite(loss)) return false;

        const clamped = Math.max(0, Math.min(100, loss));
        const isBlunder = clamped >= 12 ? 1 : 0;
        const isClean = clamped <= 3.0 ? 1 : 0;
        const alpha = this.state.totalMoves < 12 ? 0.25 : 0.10;

        if (this.state.totalMoves === 0 || !Number.isFinite(this.state.emaWpLoss)) {
            this.state.emaWpLoss = clamped;
            this.state.emaBlunderRate = isBlunder;
            this.state.emaCleanRate = isClean;
        } else {
            this.state.emaWpLoss = (1 - alpha) * this.state.emaWpLoss + alpha * clamped;
            this.state.emaBlunderRate = (1 - alpha) * (this.state.emaBlunderRate ?? 0) + alpha * isBlunder;
            this.state.emaCleanRate = (1 - alpha) * (this.state.emaCleanRate ?? 0) + alpha * isClean;
        }
        this.state.totalMoves++;
        this.save();
        return true;
    }

    recordGame(entries = [], playerColor = 'w', gameKey = '') {
        if (!Array.isArray(entries) || entries.length < 4) return 0;
        const dedupeKey = gameKey || `${playerColor}:${entries.length}:${entries[0]?.fen || ''}:${entries[entries.length - 1]?.fen || ''}`;
        if (this.recordedGameKeys.has(dedupeKey)) return 0;

        const me = playerColor === 'b' ? 'b' : 'w';
        let recorded = 0;
        for (let i = 0; i < entries.length; i++) {
            const entry = entries[i];
            if (entry?.color !== me) continue;
            const prev = i > 0 ? entries[i - 1] : null;
            const loss = wpLossFromEntry(entry, prev);
            if (Number.isFinite(loss) && this.recordMove({ wpLoss: loss })) recorded++;
        }
        if (recorded > 0) {
            this.recordedGameKeys.add(dedupeKey);
            this.state.gamesRecorded++;
            this.save();
        }
        return recorded;
    }

    estimate({ gameHistory = [], playerColor = 'w', skillLevel = 'auto', playerElo = null, engineEloHint = null } = {}) {
        let priorElo = null;
        let priorSource = null;
        let priorWeight = 4;
        if (this.state.totalMoves >= 6 && Number.isFinite(this.state.emaWpLoss)) {
            priorElo = estimateEloFromMoveStats({
                avgWpLoss: this.state.emaWpLoss,
                blunderRate: this.state.emaBlunderRate ?? 0,
                cleanRate: this.state.emaCleanRate ?? 0,
                count: this.state.totalMoves
            });
            priorSource = 'rolling-ema';
            priorWeight = Math.min(8, 2 + this.state.totalMoves * 0.2);
        } else {
            const eye = readEloEyePrior();
            if (eye !== null) {
                priorElo = eye;
                priorSource = 'eloeye-prior';
                priorWeight = 4;
            } else if (Number.isFinite(Number(engineEloHint)) && Number(engineEloHint) > 0 && Math.abs(Number(engineEloHint) - 1500) >= 100) {
                priorElo = clampElo(Number(engineEloHint));
                priorSource = 'engine-elo-hint';
                priorWeight = 2.5;
            }
        }
        return estimateLiveElo({
            playerElo,
            skillLevel,
            gameHistory,
            playerColor,
            priorElo,
            priorSource,
            priorWeight
        });
    }

    estimateEloBand(opts = {}) {
        return this.estimate(opts).eloBand;
    }
}

function matchCase(source, replacement) {
    if (!source) return replacement;
    if (source === source.toUpperCase() && source.length > 1) return replacement.toUpperCase();
    if (source[0] === source[0].toUpperCase()) return replacement[0].toUpperCase() + replacement.slice(1);
    return replacement;
}

const CLUB_VOCAB_RULES = Object.freeze([
    [/\bprophylactic\b/gi, 'preventive'],
    [/\bprophylaxis\b/gi, 'stopping their threat early'],
    [/\bzwischenzug\b/gi, 'in-between move'],
    [/\bzugzwang\b/gi, 'being forced into a bad move'],
    [/\bdark-square\s+color\s+complex\b/gi, 'weak dark squares'],
    [/\blight-square\s+color\s+complex\b/gi, 'weak light squares'],
    [/\bcolor\s+complex\b/gi, 'squares of one color'],
    [/\bminority\s+attack\b/gi, 'queenside pawn push'],
    [/\boverextended\b/gi, 'pushed too far forward']
]);

/**
 * Translates bare advanced chess terminology into plain English for `CLUB` players.
 * Leaves `INTERMEDIATE` and `ADVANCED` prose untouched.
 */
export function adaptCoachingVocabulary(text, eloBand, { skip = false } = {}) {
    const raw = String(text || '');
    if (!raw || skip || eloBand !== 'CLUB') return raw;
    let out = raw;
    for (const [rx, repl] of CLUB_VOCAB_RULES) {
        out = out.replace(rx, m => matchCase(m, repl));
    }
    return out;
}
