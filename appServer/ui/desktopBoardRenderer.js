let modules;
let run;

const boardBounds = ({ display, frame }, rect) => {
    const sx = display.bounds.width / frame.displayWidth, sy = display.bounds.height / frame.displayHeight;
    return { x: Math.round(display.bounds.x + rect.x * sx), y: Math.round(display.bounds.y + rect.y * sy),
        width: Math.round(rect.w * sx), height: Math.round(rect.h * sy), scaleFactor: display.scaleFactor };
};

export async function readDesktopBoards(frames, visionUrl, request, exclusion, gesture) {
    modules ??= Promise.all([
        import(new URL('reader.js', visionUrl)),
        import(new URL('classifier.js', visionUrl)),
        import(new URL('pixels.js', visionUrl)),
        fetch(new URL('model/model.json', visionUrl)).then(response => {
            if(!response.ok) throw new Error('Cannot load the screen reader model metadata.');
            return response.json();
        }),
        fetch(new URL('model/model.bin', visionUrl)).then(response => {
            if(!response.ok) throw new Error('Cannot load the screen reader model weights.');
            return response.arrayBuffer();
        })
    ]).catch(error => { modules = null; throw error; });
    const [{ ScreenReader }, { SquareClassifier }, { createPixelReader }, meta, weights] = await modules;
    const { id, revision = 0 } = typeof request === 'object' ? request : { id: request };
    if(run?.id !== id) run = { id, revision, classifier: new SquareClassifier(meta, weights), readers: new Map(), archive: [] };
    if(run.revision !== revision) {
        for(const entry of run.readers.values()) entry.reader.rescan();
        run.readers.clear();
        run.revision = revision;
        run.hasState = false;
        run.unconfirmed = false;
        run.selected = run.lastSelected = null;
    }
    const generation = revision ? `${id}:${revision}` : id;
    const thorough = !run.hasState;
    for(const key of run.readers.keys())
        if(!frames.some(({ display }) => display.id === key)) {
            run.readers.get(key).reader.rescan();
            run.readers.delete(key);
        }
    for(const frame of frames) {
        const inside = rect => {
            const { display } = frame;
            const x = display.bounds.x + (rect.x + rect.w / 2) * display.bounds.width / frame.frame.displayWidth;
            const y = display.bounds.y + (rect.y + rect.h / 2) * display.bounds.height / frame.frame.displayHeight;
            return x >= exclusion.x && x < exclusion.x + exclusion.width
                && y >= exclusion.y && y < exclusion.y + exclusion.height;
        };
        let entry = run.readers.get(frame.display.id);
        if(!entry) {
            entry = { pixels: createPixelReader(), revision: 0 };
            entry.reader = new ScreenReader(run.classifier, { archive: run.archive, thorough, emit: message => {
                if(message.type === 'state') {
                    entry.state = message;
                    entry.revision++;
                } else if(message.type === 'lost' || message.type === 'found') entry.state = null;
            } });
            run.readers.set(frame.display.id, entry);
        }
        // A focused GUI window covers what is behind it. An unfocused one may be behind the
        // chess window, so its area is only avoided while another board is visible.
        entry.reader.exclude = exclusion && !exclusion.soft ? inside : () => false;
        entry.reader.avoid = exclusion?.soft ? inside : null;
        const serial = frame.frame.timestamp;
        const boundsKey = JSON.stringify([frame.display.bounds, frame.frame.displayWidth, frame.frame.displayHeight, exclusion]);
        const reader = entry.reader;
        if(thorough && !reader.thorough) {
            reader.searching = true;
            reader.searchCandidateAt = performance.now();
        }
        reader.thorough = thorough;
        const matches = hint => {
            if(!hint || !reader.lock || hint.readerId !== `${generation}:${frame.display.id}`
                || hint.positionId !== reader.game.publishedFen || hint.orientation !== reader.game.bottom) return false;
            const bounds = boardBounds(frame, reader.lock);
            return Object.keys(bounds).every(key => bounds[key] === hint.bounds[key]);
        };
        // An idle read of the last held video frame isn't a post-release look.
        if(entry.heldFrame?.serial !== serial || !matches(entry.heldFrame?.gesture)) entry.heldFrame = null;
        reader.gesture = entry.heldFrame?.gesture || null;
        if(matches(gesture)) {
            if(gesture.to === null) {
                entry.heldFrame = { serial, gesture };
                reader.gesture = gesture;
            } else if(!entry.heldFrame) {
                if(entry.dropId !== gesture.dropId) {
                    entry.dropId = gesture.dropId;
                    entry.firstDropFrame = serial;
                    entry.dropAt = performance.now();
                }
                if(gesture.expires >= Date.now())
                    reader.gesture = { ...gesture, confirmedFrames: entry.firstDropFrame !== serial };
            }
        }
        if(entry.serial === serial && entry.boundsKey === boundsKey && performance.now() - reader.lastFrameAt < 250
            && performance.now() < reader.huntAt)
            entry.reader.idle();
        else {
            entry.reader.frame(entry.pixels.frame(frame.frame));
            entry.serial = serial;
            entry.boundsKey = boundsKey;
        }
        entry.frame = frame;
        entry.confirmedDrop = null;
        if(gesture?.to != null && matches(gesture) && !entry.heldFrame && entry.dropId === gesture.dropId
            && entry.reportedDrop !== gesture.dropId && entry.firstDropFrame !== serial && performance.now() - entry.dropAt >= 100
            && entry.state && !reader.needsState && reader.tracker.matchesAcceptedBoard()) {
            entry.confirmedDrop = entry.reportedDrop = gesture.dropId;
        }
    }
    const selected = [...run.readers.values()].filter(entry => entry.reader.lock)
        .sort((a, b) => Number(Boolean(b.state)) - Number(Boolean(a.state))
            || b.reader.lock.w * b.reader.lock.h - a.reader.lock.w * a.reader.lock.h)[0];
    if(!selected) {
        const events = run.hasState || run.unconfirmed ? [{ type: 'lost' }] : [];
        run.hasState = false;
        run.unconfirmed = false;
        run.selected = null;
        const huntAt = Math.min(...[...run.readers.values()].map(entry => entry.reader.huntAt));
        return { events, bounds: null, locked: false, hunting: true,
            ...(Number.isFinite(huntAt) ? { retryIn: Math.max(1, huntAt - performance.now()) } : {}) };
    }
    const switched = run.selected !== selected;
    const differentBoard = run.lastSelected && run.lastSelected !== selected;
    run.selected = selected;
    const events = [];
    const bounds = boardBounds(selected.frame, selected.reader.lock);
    if(!selected.state) {
        const unconfirmed = run.lastSelected === selected && run.lastBoundsKey === JSON.stringify(bounds);
        const lost = run.hasState || run.unconfirmed && !unconfirmed;
        // A held press only lifted (or highlighted) one piece. The board itself is still
        // there, so drawings keep their place until the release is read.
        const held = unconfirmed && selected.reader.wasHeld;
        const events = lost ? [unconfirmed ? { type: 'lost', unconfirmed: true, ...(held ? { held } : {}) } : { type: 'lost' }] : [];
        run.unconfirmed = Boolean(unconfirmed && (run.unconfirmed || run.hasState));
        run.hasState = false;
        const retryAt = selected.reader.retryAt;
        const place = held ? { bounds, readerId: `${generation}:${selected.frame.display.id}`, locked: true }
            : { bounds: null, locked: false };
        return { events, ...place,
            ...(Number.isFinite(retryAt) ? { retryIn: Math.max(1, retryAt - performance.now()) } : {}) };
    }
    run.hasState = true;
    run.unconfirmed = false;
    run.lastSelected = selected;
    run.lastBoundsKey = JSON.stringify(bounds);
    if(selected.state && (switched || selected.sentRevision !== selected.revision)) {
        const { state, cols, rows, event } = selected.state;
        events.push({ type: 'state', state, cols, rows, event: differentBoard ? 'new' : event });
        selected.sentRevision = selected.revision;
    }
    const { frame, display } = selected.frame;
    const readerId = `${generation}:${display.id}`;
    const rect = selected.reader.lock;
    const rectKey = JSON.stringify([rect.x, rect.y, rect.w, rect.h]);
    if(switched || events.length || selected.confirmedDrop !== null || selected.rectKey !== rectKey || performance.now() - selected.sentAt >= 250) {
        events.push({ type: 'geometry', geometry: {
            browser: 'capture', readerId, innerWidth: frame.displayWidth, innerHeight: frame.displayHeight,
            rect: { left: rect.x, top: rect.y, width: rect.w, height: rect.h }
        } });
        selected.rectKey = rectKey;
        selected.sentAt = performance.now();
    }
    const retryAt = selected.reader.retryAt;
    return { events, readerId, confirmedDrop: selected.confirmedDrop, locked: Boolean(selected.state),
        ...(Number.isFinite(retryAt) ? { retryIn: Math.max(1, retryAt - performance.now()) } : {}),
        bounds };
}
