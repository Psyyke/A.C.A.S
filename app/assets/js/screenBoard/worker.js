import { SquareClassifier } from './classifier.js';
import { ScreenReader } from './reader.js';
import { createPixelReader } from './pixels.js';

// Off-main-thread screen reader. Frames come from a transferred MediaStreamTrackProcessor
// stream where available, otherwise the page posts ImageBitmaps when asked. Worker timers
// and messages are not throttled like hidden tabs, which matters because the chess tab is
// usually the one in front.

const STREAM_QUIET_MS = 500;

let reader = null;
let busy = false;
let stopped = false;
let frames = 0;
let frameMs = 0;
let lastStreamAt = 0;
let streamRevision = 0;
let lastPullStamp = null;
let lastPullReadAt = -Infinity;
let lastGeometryAt = -Infinity;
let stateDims = null;
let quietGeometry = null;

const pixels = createPixelReader();

function handle(source, pulled = false) {
    if(busy || stopped || !reader) return;
    busy = true;
    const started = performance.now();
    try {
        const duplicate = pulled && Number.isFinite(source.timestamp) && source.timestamp === lastPullStamp
            && started - lastPullReadAt < 250 && started < reader.huntAt;
        if(duplicate) reader.idle();
        else {
            reader.frame(pixels.frame(source));
            if(pulled) { lastPullStamp = source.timestamp; lastPullReadAt = started; }
        }
        const sendGeometry = reader.lock && !reader.needsState && stateDims && performance.now() - lastGeometryAt >= 250;
        if(!duplicate) quietGeometry = null;
        if(reader.lock && (sendGeometry || !duplicate && (Number.isFinite(reader.retryAt) || reader.game.pending)))
            quietGeometry ??= pixels.geometry(source, reader.lock);
        if(sendGeometry) {
            postMessage(quietGeometry ? { type: 'geometry', geometry: quietGeometry } : { type: 'lost' });
            lastGeometryAt = performance.now();
        }
        frames++;
        frameMs = performance.now() - started;
    } catch(error) {
        postMessage({ type: 'error', message: error.message });
    } finally {
        busy = false;
    }
}

async function pump(readable) {
    const reader = readable.getReader();
    while(!stopped) {
        const { value: frame, done } = await reader.read();
        if(done) break;
        lastStreamAt = performance.now();
        streamRevision++;
        // Frames that queue up while one is in flight are dropped, the newest one wins.
        handle(frame);
        frame.close();
    }
    if(!stopped) postMessage({ type: 'ended' });
}

setInterval(() => {
    if(stopped || busy || !reader) return;
    try { reader.idle(); }
    catch(error) { postMessage({ type: 'error', message: error.message }); }
}, 10);

setInterval(() => {
    if(stopped || !reader) return;
    postMessage({ type: 'status', locked: Boolean(reader.lock), cols: reader.lock?.cols, rows: reader.lock?.rows,
        stats: { frames, frameMs, locateMs: reader.locateMs, classifyMs: reader.tracker?.classifyMs ?? 0 } });
}, 1000);

onmessage = ({ data }) => {
    try {
        if(data.type === 'init') {
            const classifier = new SquareClassifier(data.meta, data.weights);
            reader = new ScreenReader(classifier, { thorough: true, emit: message => {
                if(message.type === 'state') {
                    stateDims = `${message.cols}x${message.rows}`;
                    lastGeometryAt = -Infinity;
                }
                else if(message.type === 'lost') stateDims = null;
                if(message.type === 'found') {
                    if(stateDims) {
                        stateDims = null;
                        postMessage({ type: 'lost', unconfirmed: true });
                    }
                    return;
                }
                postMessage(message);
                // Idle confirmation belongs to the last captured frame. Use its own
                // reference, not a possibly older video-element frame or a 500ms wait.
                if(message.type === 'state' && !busy && quietGeometry) {
                    postMessage({ type: 'geometry', geometry: quietGeometry });
                    lastGeometryAt = performance.now();
                }
            } });
            // A quiet stream must not postpone a due hunt or leave a false candidate locked.
            setInterval(() => {
                if(stopped || busy) return;
                const now = performance.now();
                if(data.pull || now >= reader.huntAt || now - lastStreamAt > STREAM_QUIET_MS
                    || reader.lock && reader.needsState && now - reader.lastFrameAt >= 250) {
                    lastStreamAt = data.pull ? 0 : now;
                    postMessage({ type: 'pull', streamRevision });
                }
            }, 16);
            postMessage({ type: 'ready' });
        } else if(data.type === 'stream') {
            pump(data.readable).catch(error => postMessage({ type: 'error', message: error.message }));
        } else if(data.type === 'frame') {
            if(data.streamRevision === streamRevision) handle(data.bitmap, true);
            data.bitmap.close();
        } else if(data.type === 'stop') {
            stopped = true;
            close();
        }
    } catch(error) {
        postMessage({ type: 'error', message: error.message });
    }
};
