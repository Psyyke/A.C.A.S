// One bounded capture/match pipeline for every client. Shape updates never queue
// frames, and CPU-heavy pixel work never runs on Electron's UI thread.
export class CaptureBoardResolver {
    constructor({ processBatch, interval = 250 }) {
        Object.assign(this, { processBatch, interval });
        this.pending = [];
        this.active = [];
        this.nextId = 0;
        this.lastCaptureAt = -Infinity;
        this.stats = { frames: 0, captureMs: 0, matchMs: 0 };
    }

    resolve(geometry, dimensions, latestGeometry = () => geometry) {
        if(this.closed) return Promise.reject(new Error('Screen matching is closed.'));
        if(this.pending.length + this.active.length >= 16)
            return Promise.reject(Object.assign(new Error('Capture matching limit reached.'), { screenBoardCode: 'overlayLimit' }));
        return new Promise((resolve, reject) => {
            this.pending.push({ id: ++this.nextId, latestGeometry, dimensions, resolve, reject });
            this.schedule();
        });
    }

    schedule() {
        if(this.closed || this.busy || this.timer || !this.pending.length) return;
        this.timer = setTimeout(() => {
            this.timer = null;
            this.run();
        }, Math.max(0, this.interval - (performance.now() - this.lastCaptureAt)));
    }

    async run() {
        this.busy = true;
        this.lastCaptureAt = performance.now();
        this.active = this.pending.splice(0);
        try {
            const requests = this.active.map(({ id, latestGeometry, dimensions }) =>
                ({ id, reference: latestGeometry().reference, dimensions }));
            const message = await this.processBatch(requests);
            if(this.closed) return;
            this.stats = { frames: this.stats.frames + 1, captureMs: message.captureMs,
                matchMs: message.matchMs, sampledPixels: message.sampledPixels };
            for(const request of this.active) request.resolve(message.results.find(result => result.id === request.id).bounds);
        } catch(error) { this.fail(error); }
        finally {
            this.active = [];
            this.busy = false;
            this.schedule();
        }
    }

    fail(error) {
        for(const request of [...this.active, ...this.pending]) request.reject(error);
        this.active = [];
        this.pending = [];
        this.busy = false;
    }

    close() {
        this.closed = true;
        clearTimeout(this.timer);
        this.fail(new Error('Screen matching is closed.'));
    }
}
