const ENGINE = 'stockfish-18-lite-single';
// A viewed position gets this long at most, so a forgotten viewer never keeps a core busy.
const SEARCH_MS = 30000;
const MAX_RESULTS = 200;

// An engine line only scores its root, so the bundled Stockfish scores whichever step the user is viewing.
export default class FutureEval {
    constructor(onUpdate, { WorkerClass = globalThis.Worker } = {}) {
        this.onUpdate = onUpdate;
        this.WorkerClass = WorkerClass;
        this.results = new Map();
    }

    get(fen) {
        return this.results.get(fen);
    }

    analyse(fen) {
        if(this.failed || this.wanted === fen) return;
        this.wanted = fen;
        if(!this.worker) this.load();
        else this.next();
    }

    load() {
        try {
            this.worker = new this.WorkerClass(new URL(`../../engines/${ENGINE}/${ENGINE}.js`, import.meta.url));
        } catch {
            this.failed = true;
            return;
        }
        this.worker.onmessage = event => String(event.data).split(/\r?\n/).forEach(line => this.message(line.trim()));
        this.worker.onerror = () => this.fail();
        this.worker.postMessage('uci');
    }

    message(line) {
        if(line === 'uciok') this.worker.postMessage('isready');
        else if(line === 'readyok' && !this.ready) {
            this.ready = true;
            this.next();
        } else if(line.startsWith('bestmove')) {
            clearTimeout(this.guard);
            const search = this.search;
            this.search = null;
            const result = search && !search.stopped ? this.results.get(search.fen) : null;
            if(result) result.done = true;
            this.next();
        } else if(line.startsWith('info ') && this.search && !this.search.stopped) this.info(line);
    }

    info(line) {
        if(/\b(?:upperbound|lowerbound)\b/.test(line) || /\bmultipv (?!1\b)/.test(line)) return;
        const depth = Number(line.match(/\bdepth (\d+)/)?.[1]);
        const score = line.match(/\bscore (cp|mate) (-?\d+)/);
        const best = line.match(/\bpv (\S+)/)?.[1];
        const fen = this.search.fen, previous = this.results.get(fen);
        // A resumed search starts shallow again, so keep the deeper answer until it catches up.
        if(!depth || !score || !best || previous && previous.depth > depth) return;
        this.results.delete(fen);
        this.results.set(fen, { depth, best, done: false,
            cp: score[1] === 'cp' ? Number(score[2]) : null, mate: score[1] === 'mate' ? Number(score[2]) : null });
        if(this.results.size > MAX_RESULTS) this.results.delete(this.results.keys().next().value);
        if(!previous || previous.depth !== depth || previous.best !== best) this.onUpdate(fen);
    }

    next() {
        if(!this.ready || this.failed) return;
        if(this.search) {
            // The engine answers a stop with bestmove, which starts the wanted position.
            if(this.search.fen !== this.wanted && !this.search.stopped) {
                this.search.stopped = true;
                this.worker.postMessage('stop');
            }
            return;
        }
        const fen = this.wanted;
        if(!fen || this.results.get(fen)?.done) return;
        this.search = { fen };
        this.worker.postMessage(`position fen ${fen}`);
        this.worker.postMessage(`go movetime ${SEARCH_MS}`);
        // A worker that never answers is shut down instead of left searching.
        this.guard = setTimeout(() => this.fail(), SEARCH_MS + 5000);
    }

    fail() {
        this.close();
        this.failed = true;
    }

    // Results are keyed by FEN, so they stay valid for the next time the viewer opens.
    close() {
        clearTimeout(this.guard);
        this.worker?.terminate();
        this.worker = this.search = this.wanted = null;
        this.ready = this.failed = false;
    }
}
