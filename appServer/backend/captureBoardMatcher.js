// Match the captured board, not the GUI window. Display images and coordinates
// stay local to the Calculation Server.
const fullWidth = image => image.fullWidth ?? image.width;
const fullHeight = image => image.fullHeight ?? image.height;
const localRect = (rect, image) => ({ ...rect, x: rect.x - (image.left || 0), y: rect.y - (image.top || 0) });
const cacheKey = (displays, dimensions) => JSON.stringify([dimensions, displays.map(({ display, image }) =>
    [display.id, display.bounds, display.scaleFactor, fullWidth(image), fullHeight(image)])]);

function difference(image, rect, reference) {
    const { data, width, height } = image;
    let error = 0;
    for(let y = 0; y < 64; y++) for(let x = 0; x < 64; x++) {
        const px = rect.x + (x + 0.5) * rect.w / 64 - 0.5;
        const py = rect.y + (y + 0.5) * rect.h / 64 - 0.5;
        if(px < 0 || py < 0 || px >= width - 1 || py >= height - 1) return Infinity;
        const ix = Math.floor(px), iy = Math.floor(py), tx = px - ix, ty = py - iy;
        const p = (iy * width + ix) * 4, r = (y * 64 + x) * 3;
        for(let c = 0; c < 3; c++) {
            const top = data[p + c] * (1 - tx) + data[p + 4 + c] * tx;
            const bottom = data[p + width * 4 + c] * (1 - tx) + data[p + width * 4 + 4 + c] * tx;
            error += Math.abs(top * (1 - ty) + bottom * ty - reference[r + c]);
        }
    }
    return error / reference.length;
}

// Fit the board's grid lines, not its pieces. This keeps the rectangle steady when
// pieces, highlights and our own arrows change, and avoids another full-screen scan.
function alignGrid(image, rect, dimensions) {
    const { data, width, height } = image;
    const axis = vertical => {
        const count = dimensions[vertical ? 0 : 1], across = dimensions[vertical ? 1 : 0];
        const origin = rect[vertical ? 'x' : 'y'], step = rect[vertical ? 'w' : 'h'] / count;
        const crossOrigin = rect[vertical ? 'y' : 'x'], crossStep = rect[vertical ? 'h' : 'w'] / across;
        const radius = Math.max(4, Math.min(16, Math.ceil(step * 0.12)));
        const lines = [];
        for(let line = 1; line < count; line++) {
            const center = Math.round(origin + line * step), scores = [];
            let peak = 0;
            for(let d = -radius; d <= radius; d++) {
                const pos = center + d;
                let score = 0, samples = 0;
                if(pos < 1 || pos >= (vertical ? width : height)) { scores.push(0); continue; }
                for(let cross = 0; cross < across; cross++) for(const part of [0.12, 0.88]) {
                    const q = Math.floor(crossOrigin + (cross + part) * crossStep);
                    if(q < 0 || q >= (vertical ? height : width)) continue;
                    const p = (vertical ? q * width + pos : pos * width + q) * 4;
                    const before = p - (vertical ? 4 : width * 4);
                    score += Math.abs(data[p] - data[before]) + Math.abs(data[p + 1] - data[before + 1])
                        + Math.abs(data[p + 2] - data[before + 2]);
                    samples++;
                }
                score /= samples || 1;
                scores.push(score);
                peak = Math.max(peak, score);
            }
            if(peak < 24) continue;
            let sum = 0, weighted = 0;
            scores.forEach((value, i) => {
                if(value >= peak * 0.85) { sum += value; weighted += (center + i - radius) * value; }
            });
            lines.push([line, weighted / sum]);
        }
        if(lines.length < Math.max(2, Math.ceil((count - 1) * 0.6))) return null;
        let si = 0, sp = 0, sii = 0, sip = 0;
        for(const [i, p] of lines) { si += i; sp += p; sii += i * i; sip += i * p; }
        const n = lines.length, spacing = (n * sip - si * sp) / (n * sii - si * si);
        const start = (sp - spacing * si) / n;
        if(!Number.isFinite(spacing) || Math.abs(spacing / step - 1) > 0.08
            || lines.some(([i, p]) => Math.abs(p - start - i * spacing) > 1.5)) return null;
        return [start, spacing * count];
    };
    const x = axis(true), y = axis(false);
    if(!x || !y || x[0] < -1 || y[0] < -1 || x[0] + x[1] > width + 1 || y[0] + y[1] > height + 1) return null;
    return { x: x[0], y: y[0], w: x[1], h: y[1] };
}

function locateMatches(displays, vision, dimensions) {
    const matches = [];
    for(const [displayIndex, { image }] of displays.entries()) {
        const { img, scale } = vision.downscale(image, 960);
        const sample = vision.imageSampler(image);
        for(const candidate of vision.locateBoards(img)) {
            if(candidate.cols !== dimensions[0] || candidate.rows !== dimensions[1]) continue;
            const coarse = { x: candidate.x * scale, y: candidate.y * scale,
                w: candidate.w * scale, h: candidate.h * scale };
            const aligned = alignGrid(image, coarse, dimensions);
            if(aligned) {
                matches.push({ rect: aligned, displayIndex, width: image.width, height: image.height });
                continue;
            }
            const margin = Math.ceil(Math.max(candidate.sx, candidate.sy) * scale);
            const x = Math.max(0, Math.floor(candidate.x * scale) - margin);
            const y = Math.max(0, Math.floor(candidate.y * scale) - margin);
            const w = Math.min(image.width - x, Math.ceil(candidate.w * scale) + margin * 2);
            const h = Math.min(image.height - y, Math.ceil(candidate.h * scale) + margin * 2);
            const fine = vision.locateOnScreen((sx, sy, sw, sh, ow, oh) =>
                sample(x + sx, y + sy, sw, sh, ow, oh), w, h);
            if(!fine || fine.cols !== dimensions[0] || fine.rows !== dimensions[1]) continue;
            const rect = { x: x + fine.x, y: y + fine.y, w: fine.w, h: fine.h };
            matches.push({ rect: alignGrid(image, rect, dimensions) || rect,
                displayIndex, width: image.width, height: image.height });
        }
    }
    return matches;
}

function selectMatch(reference, displays, candidates) {
    const matches = [];
    for(const candidate of candidates) {
        const source = displays[candidate.displayIndex];
        if(!source || fullWidth(source.image) !== candidate.width || fullHeight(source.image) !== candidate.height) continue;
        const score = difference(source.image, localRect(candidate.rect, source.image), reference);
        if(score <= 18) matches.push({ ...candidate, ...source, score });
    }
    matches.sort((a, b) => a.score - b.score);
    if(!matches.length || matches[1] && matches[1].score - matches[0].score < 3) return null;
    const { rect, display, image } = matches[0];
    const sx = display.bounds.width / fullWidth(image), sy = display.bounds.height / fullHeight(image);
    const left = Math.round(display.bounds.x + rect.x * sx), top = Math.round(display.bounds.y + rect.y * sy);
    return { x: left, y: top, width: Math.round(display.bounds.x + (rect.x + rect.w) * sx) - left,
        height: Math.round(display.bounds.y + (rect.y + rect.h) * sy) - top, scaleFactor: display.scaleFactor };
}

export class CaptureBoardMatcher {
    constructor(vision, { now = Date.now, rescanMs = 1500 } = {}) {
        Object.assign(this, { vision, now, rescanMs });
        this.cache = new Map();
    }

    regions(displays, dimensions) {
        const regions = displays.map(() => null);
        for(const size of dimensions) {
            const cached = this.cache.get(cacheKey(displays, size));
            if(!cached?.candidates.length || this.now() - cached.at >= this.rescanMs) return null;
            for(const candidate of cached.candidates) {
                const { rect, displayIndex, width, height } = candidate;
                const margin = Math.max(24, Math.ceil(Math.max(rect.w / size[0], rect.h / size[1]) * 0.2));
                const region = { x: Math.max(0, Math.floor(rect.x - margin)),
                    y: Math.max(0, Math.floor(rect.y - margin)),
                    right: Math.min(width, Math.ceil(rect.x + rect.w + margin)),
                    bottom: Math.min(height, Math.ceil(rect.y + rect.h + margin)) };
                const previous = regions[displayIndex];
                regions[displayIndex] = previous ? { x: Math.min(previous.x, region.x), y: Math.min(previous.y, region.y),
                    right: Math.max(previous.right, region.right), bottom: Math.max(previous.bottom, region.bottom) } : region;
            }
        }
        return regions.map(region => region
            ? { x: region.x, y: region.y, w: region.right - region.x, h: region.bottom - region.y }
            : { x: 0, y: 0, w: 1, h: 1 });
    }

    match(reference, displays, dimensions) {
        // Cache geometry only. Screen pixels and capture references are not retained.
        const key = cacheKey(displays, dimensions);
        let cached = this.cache.get(key);
        if(cached && this.now() - cached.at < this.rescanMs) {
            const tracked = [];
            for(const candidate of cached.candidates) {
                const source = displays[candidate.displayIndex];
                const rect = source && alignGrid(source.image, localRect(candidate.rect, source.image), dimensions);
                if(rect) tracked.push({ ...candidate, rect: { ...rect,
                    x: rect.x + (source.image.left || 0), y: rect.y + (source.image.top || 0) } });
            }
            if(tracked.length === cached.candidates.length) {
                const result = selectMatch(reference, displays, tracked);
                if(result) {
                    cached.candidates = tracked;
                    return result;
                }
            }
        }
        // The caller can retry from the same frozen video frame, without taking
        // another screenshot, when a crop no longer contains a trustworthy board.
        if(displays.some(({ image }) => image.width !== fullWidth(image) || image.height !== fullHeight(image))) return null;
        const candidates = locateMatches(displays, this.vision, dimensions);
        cached = { at: this.now(), candidates };
        this.cache.delete(key);
        this.cache.set(key, cached);
        if(this.cache.size > 16) this.cache.delete(this.cache.keys().next().value);
        return selectMatch(reference, displays, candidates);
    }
}

export function matchCaptureBoard(reference, displays, vision, dimensions) {
    return new CaptureBoardMatcher(vision).match(reference, displays, dimensions);
}
