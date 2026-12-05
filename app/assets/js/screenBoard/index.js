import { ScreenBoardSession } from './session.js';
import { screenBoardText } from './translations.js';

// Screenshare board reader. The page owns the capture and the A.C.A.S instance, the
// worker does all pixel work. The instance looks like any other site to the rest of the GUI.

const MODEL_URL = new URL('./model/', import.meta.url);

// Mobile browsers without display capture simply have no getDisplayMedia.
export function isScreenBoardSupported() {
    return Boolean(window.isSecureContext && navigator.mediaDevices?.getDisplayMedia
        && typeof Worker === 'function' && typeof OffscreenCanvas === 'function'
        && typeof createImageBitmap === 'function');
}

let active = null;

async function loadModel() {
    const [meta, weights] = await Promise.all([
        fetch(new URL('model.json', MODEL_URL)).then(response => response.json()),
        fetch(new URL('model.bin', MODEL_URL)).then(response => response.arrayBuffer())
    ]);
    return { meta, weights };
}

function say(kind, message) {
    if(typeof toast !== 'undefined' && toast[kind]) toast[kind](message);
    else console.log(`[Screen board] ${message}`);
}

export function isScreenBoardActive() { return Boolean(active); }

export async function startScreenBoard({ onChange, onActivationRequired } = {}) {
    if(active) return active;
    let stream;
    try {
        stream = await navigator.mediaDevices.getDisplayMedia({
            video: { frameRate: { ideal: 60, max: 60 }, width: { max: 1920 }, height: { max: 1920 } }, audio: false,
            selfBrowserSurface: 'exclude', surfaceSwitching: 'include', preferCurrentTab: false
        });
    } catch(error) {
        if(error?.name === 'InvalidStateError' && onActivationRequired) {
            onActivationRequired();
        } else if(error?.name !== 'NotAllowedError' && error?.name !== 'AbortError') {
            console.error('[Screen board] Capture failed:', error);
            say('error', screenBoardText('captureFailed'));
        }
        return null;
    }

    const [track] = stream.getVideoTracks();
    const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    const session = new ScreenBoardSession(reason => run.stop(reason));
    const run = active = { stream, track, worker, session, stopped: false, onChange };

    const stop = reason => {
        if(run.stopped) return;
        run.stopped = true;
        worker.postMessage({ type: 'stop' });
        setTimeout(() => worker.terminate(), 200);
        track.stop();
        run.video?.remove();
        session.close();
        if(active === run) active = null;
        if(reason) say('message', screenBoardText(reason));
        onChange?.(false);
    };
    run.stop = stop;

    worker.onmessage = ({ data }) => {
        if(run.stopped) return;
        if(['state', 'geometry', 'lost'].includes(data.type)) session.receive(data);
        else if(data.type === 'status') {
            run.status = data;
        } else if(data.type === 'pull') {
            const video = run.video;
            if(!video || video.readyState < 2 || run.pulling) return;
            run.pulling = true;
            const capture = typeof VideoFrame === 'function' ? Promise.resolve().then(() => new VideoFrame(video))
                : createImageBitmap(video);
            capture.then(bitmap => {
                if(run.stopped) bitmap.close();
                else worker.postMessage({ type: 'frame', bitmap, streamRevision: data.streamRevision }, [bitmap]);
            }).catch(error => {
                if(!run.stopped) console.warn('[Screen board] Cannot capture video frame:', error);
            }).finally(() => { run.pulling = false; });
        } else if(data.type === 'error') {
            console.warn('[Screen board] Worker error:', data.message);
        } else if(data.type === 'ended') {
            stop('ended');
        }
    };
    worker.onerror = error => {
        console.error('[Screen board] Worker crashed:', error);
        stop('crashed');
    };
    track.addEventListener('ended', () => stop('ended'));

    try {
        // A capture only sends frames when the screen changes, so a still board could starve
        // the stream. The video element always holds the latest frame for the worker to pull.
        const video = run.video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.srcObject = stream;
        video.style.cssText = 'position:fixed;width:2px;height:2px;opacity:0;pointer-events:none;left:0;top:0';
        document.body.appendChild(video);
        const playing = video.play();
        const { meta, weights } = await loadModel();
        await playing;
        const direct = typeof MediaStreamTrackProcessor === 'function';
        worker.postMessage({ type: 'init', meta, weights, pull: !direct }, [weights]);
        if(direct) {
            const processor = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 });
            worker.postMessage({ type: 'stream', readable: processor.readable }, [processor.readable]);
        }
    } catch(error) {
        console.error('[Screen board] Setup failed:', error);
        stop();
        say('error', screenBoardText('setupFailed'));
        return null;
    }

    onChange?.(true);
    say('message', screenBoardText('started'));
    return run;
}

export function stopScreenBoard() {
    active?.stop('stopped');
}
