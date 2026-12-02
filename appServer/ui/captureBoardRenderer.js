import { CaptureBoardMatcher } from '../backend/captureBoardMatcher.js';
import { readDesktopBoards } from './desktopBoardRenderer.js';

const sources = new Map();
let matcher;
let lastReaderAt = -Infinity;

async function openSource(display, fps) {
    await window.captureBoard.selectSource(display.sourceId);
    const scale = Math.min(display.scaleFactor, 1920 / Math.max(display.bounds.width, display.bounds.height));
    const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: fps, max: fps },
            width: { max: Math.round(display.bounds.width * scale) },
            height: { max: Math.round(display.bounds.height * scale) } }, audio: false
    });
    const canvas = new OffscreenCanvas(1, 1);
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = stream;
    try {
        await video.play();
        if(video.readyState < 2) await new Promise(resolve => video.addEventListener('loadeddata', resolve, { once: true }));
    } catch(error) {
        stream.getTracks().forEach(track => track.stop());
        throw error;
    }
    return { stream, fps, video, canvas, ctx: canvas.getContext('2d', { willReadFrequently: true }) };
}

window.captureBoard.onRequest(async ({ requests, displays, visionUrl, readerId, exclusion, gesture }) => {
    const frames = [];
    try {
        const started = performance.now();
        if(readerId) lastReaderAt = started;
        const fps = started - lastReaderAt < 1000 ? 60 : 4;
        matcher ??= new CaptureBoardMatcher(await import(visionUrl));
        for(const [id, source] of sources) if(!displays.some(display => display.sourceId === id)) {
            source.stream.getTracks().forEach(track => track.stop());
            sources.delete(id);
        }
        for(const display of displays) {
            let source = sources.get(display.sourceId);
            if(source && source.stream.getVideoTracks()[0].readyState === 'ended') {
                sources.delete(display.sourceId);
                source = null;
            }
            if(!source) {
                source = await openSource(display, fps);
                sources.set(display.sourceId, source);
            } else if(source.fps !== fps) {
                const [track] = source.stream.getVideoTracks();
                await track.applyConstraints({ ...track.getConstraints(), frameRate: { ideal: fps, max: fps } });
                source.fps = fps;
            }
            const frame = new VideoFrame(source.video);
            frames.push({ display, source, frame, image: { width: frame.displayWidth, height: frame.displayHeight } });
        }
        let sampledPixels = 0, captureMs = performance.now() - started;
        const read = regions => {
            const before = performance.now();
            const images = frames.map(({ display, source, frame, image }, index) => {
                const rect = regions?.[index] || { x: 0, y: 0, w: image.width, h: image.height };
                const { canvas, ctx } = source;
                if(canvas.width !== rect.w || canvas.height !== rect.h) { canvas.width = rect.w; canvas.height = rect.h; }
                ctx.drawImage(frame, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);
                sampledPixels += rect.w * rect.h;
                return { display, image: { width: rect.w, height: rect.h,
                    data: ctx.getImageData(0, 0, rect.w, rect.h).data, left: rect.x, top: rect.y,
                    fullWidth: image.width, fullHeight: image.height } };
            });
            captureMs += performance.now() - before;
            return images;
        };
        const match = images => requests.map(({ id, reference, dimensions }) =>
            ({ id, bounds: matcher.match(reference, images, dimensions) }));
        let results = [];
        if(requests.length) {
            const regions = matcher.regions(frames, requests.map(request => request.dimensions));
            results = match(read(regions));
            if(regions && results.some(result => !result.bounds)) results = match(read(null));
        }
        const reader = readerId ? await readDesktopBoards(frames, visionUrl, readerId, exclusion, gesture) : undefined;
        window.captureBoard.report({ results, captureMs, matchMs: performance.now() - started - captureMs, sampledPixels, reader });
    } catch(error) {
        window.captureBoard.report({ error: error.message,
            ...(['InvalidStateError', 'NotReadableError', 'AbortError'].includes(error.name)
                ? { errorCode: 'captureTransient' } : {}) });
    } finally {
        frames.forEach(({ frame }) => frame.close());
    }
});
