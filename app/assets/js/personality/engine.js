import { Chess } from '../../engines/libraries/chessjs/chess.js';
import { verboseMoves } from '../../engines/pena-v2/binprop-chess.js';

/**
 * @typedef {'auto'|'stockfish-17-lite-single'|'stockfish-18-lite-single'|'stockfish-19-lite-single'|'stockfish-19'} PersonalityEngineName
 * @typedef {{engine?: PersonalityEngineName, threads?: number, hashMb?: number,
 * loadTimeoutMs?: number, searchTimeoutMs?: number}} PersonalityEngineSettings
 * @typedef {{movetimeMs?: number, nodes?: number}} PersonalitySearchLimits
 */
const engines = new Set(['auto', 'stockfish-17-lite-single', 'stockfish-18-lite-single', 'stockfish-19-lite-single', 'stockfish-19']);
const integer = (value, min, max, name) => {
    if(!Number.isSafeInteger(value) || value < min || value > max)
        throw new RangeError(`${name} must be an integer from ${min} to ${max}.`);
    return value;
};

export function personalityEngineCapabilities() {
    const wasm = typeof WebAssembly === 'object';
    const simd = wasm && WebAssembly.validate(new Uint8Array([
        0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11
    ]));
    const isolated = globalThis.crossOriginIsolated === true;
    let sharedMemory = false;
    if(wasm && isolated && typeof SharedArrayBuffer === 'function') {
        try { sharedMemory = new WebAssembly.Memory({ initial:1, maximum:1, shared:true }).buffer instanceof SharedArrayBuffer; }
        catch { /* Shared WASM memory can be disabled independently of isolation. */ }
    }
    return Object.freeze({ wasm, simd, isolated, sharedMemory,
        hardwareConcurrency:globalThis.navigator?.hardwareConcurrency || 1 });
}

/** Auto selects the newest capable bundled variant, not necessarily the fastest. No load-error fallback. */
export function validatePersonalityEngineSettings(settings = {}, capabilities = personalityEngineCapabilities()) {
    if(!settings || typeof settings !== 'object' || Array.isArray(settings)
        || Object.keys(settings).some(key => !['engine', 'threads', 'hashMb', 'loadTimeoutMs', 'searchTimeoutMs'].includes(key)))
        throw new TypeError('Invalid PersonalityEngine settings.');
    const requested = settings.engine ?? 'stockfish-17-lite-single';
    if(!engines.has(requested)) throw new RangeError('Unknown PersonalityEngine engine.');
    if(!capabilities.wasm) throw new Error('PersonalityEngine requires WebAssembly.');
    const threaded = capabilities.simd && capabilities.isolated && capabilities.sharedMemory;
    const engine = requested === 'auto' ? (threaded ? 'stockfish-19' : 'stockfish-19-lite-single') : requested;
    if(engine === 'stockfish-19' && !threaded)
        throw new Error('Stockfish 19 multithreaded requires WASM SIMD and cross-origin isolation (COOP/COEP) with SharedArrayBuffer.');
    const threads = integer(settings.threads ?? (requested === 'auto' && threaded
        ? Math.min(2, capabilities.hardwareConcurrency) : 1), 1, engine === 'stockfish-19' ? 32 : 1, 'threads');
    return Object.freeze({ engine, threads, hashMb:integer(settings.hashMb ?? 16, 1, 1024, 'hashMb'),
        loadTimeoutMs:integer(settings.loadTimeoutMs ?? 60000, 1, 600000, 'loadTimeoutMs'),
        searchTimeoutMs:integer(settings.searchTimeoutMs ?? 60000, 1, 600000, 'searchTimeoutMs') });
}

/** @param {PersonalitySearchLimits | undefined} limits */
export function validatePersonalitySearchLimits(limits) {
    if(limits === undefined) return undefined;
    if(!limits || typeof limits !== 'object' || Array.isArray(limits)
        || Object.keys(limits).some(key => key !== 'movetimeMs' && key !== 'nodes')
        || (limits.movetimeMs === undefined) === (limits.nodes === undefined))
        throw new TypeError('limits must contain exactly one of movetimeMs or nodes.');
    return Object.freeze(limits.movetimeMs !== undefined
        ? { movetimeMs:integer(limits.movetimeMs, 1, 600000, 'movetimeMs') }
        : { nodes:integer(limits.nodes, 1, Number.MAX_SAFE_INTEGER, 'nodes') });
}

// Searches are serial within a lane. Fresh tables keep fixed-depth results independent of search order.
export class PersonalityEngine {
    /** @param {PersonalityEngineSettings & {WorkerClass?: typeof Worker}} options */
    constructor({ WorkerClass = globalThis.Worker, ...options } = {}) {
        this.capabilities = personalityEngineCapabilities();
        this.settings = validatePersonalityEngineSettings(options, this.capabilities);
        const name = this.settings.engine;
        // Bundled Stockfish scripts must be classic workers: their pthread bootstrap uses importScripts.
        this.worker = new WorkerClass(new URL(`../../engines/${name}/${name}.js`, import.meta.url));
        this.pending = null;
        this.busy = false;
        this.lastSearch = null;
        this.ready = new Promise((resolve, reject) => {
            this.initializing = { resolve, reject };
            this.timer = setTimeout(() => this.fail(new Error('Engine loading timed out.')), this.settings.loadTimeoutMs);
        });
        this.ready.catch(() => {});
        this.worker.onmessage = event => {
            try {
                if(typeof event.data === 'string') event.data.split(/\r?\n/).forEach(line => this.message(line.trim()));
                else if(event.data?.type === 'error') this.fail(new Error(event.data.message || 'Engine failed.'));
            } catch(error) { this.fail(error); }
        };
        this.worker.onerror = event => this.fail(new Error(event.message || 'Engine failed.'));
        this.worker.onmessageerror = () => this.fail(new Error('Unreadable engine response.'));
        try { this.worker.postMessage('uci'); } catch(error) { this.fail(error); }
    }

    message(line) {
        if(this.error) return;
        if(/^(?:error\b|info string (?:CRITICAL )?ERROR\b)/i.test(line)) return this.fail(new Error(line));
        if(line === 'uciok' && this.initializing) {
            for(const command of [`setoption name Threads value ${this.settings.threads}`, `setoption name Hash value ${this.settings.hashMb}`,
                'setoption name UCI_LimitStrength value false', 'isready']) this.worker.postMessage(command);
        }
        if(line === 'readyok' && this.initializing) {
            clearTimeout(this.timer);
            this.initializing.resolve();
            this.initializing = null;
        }
        const search = this.pending;
        if(!search) return;
        if(line.startsWith('info ')) search.nodes = Number(line.match(/\bnodes (\d+)/)?.[1]) || search.nodes;
        if(line.startsWith('info ') && !/\b(?:upperbound|lowerbound)\b/.test(line)) {
            const score = line.match(/\bscore (cp|mate) (-?\d+)/);
            const depth = Number(line.match(/\bdepth (\d+)/)?.[1]);
            const rank = Number(line.match(/\bmultipv (\d+)/)?.[1] || 1);
            const pv = line.match(/\bpv (.+)$/)?.[1].trim().split(/\s+/);
            const code = pv?.[0];
            if(score && depth && rank >= 1 && rank <= search.amount && search.legal.has(code)) {
                if(!search.depths.has(depth)) search.depths.set(depth, new Map());
                search.depths.get(depth).set(rank, { code, cp: score[1] === 'cp' ? Number(score[2]) : null,
                    mate: score[1] === 'mate' ? Number(score[2]) : null, depth, pv });
            }
        }
        if(line.startsWith('bestmove ')) {
            const completed = [...search.depths].filter(([, moves]) => moves.size === search.amount
                && new Set([...moves.values()].map(move => move.code)).size === search.amount
                && Array.from({ length: search.amount }, (_, index) => moves.has(index + 1)).every(Boolean));
            if(!completed.length) return this.fail(new Error('Engine returned no complete candidate set.'));
            const [achievedDepth, moves] = completed.sort(([a], [b]) => b - a)[0];
            if(!search.limits && achievedDepth < search.depth)
                return this.fail(new Error(`Engine stopped at depth ${achievedDepth}; requested depth ${search.depth}.`));
            this.lastSearch = Object.freeze({ achievedDepth, requestedDepth:search.depth ?? null,
                limits:search.limits, nodes:search.nodes, elapsedMs:performance.now() - search.started,
                engine:this.settings.engine, threads:this.settings.threads, amount:search.amount });
            this.pending = null;
            clearTimeout(search.timer);
            search.resolve([...moves].sort(([a], [b]) => a - b).map(([, move]) => move));
        }
    }

    /**
     * Exact depth by default. Explicit limits opt into the highest complete achieved depth;
     * an optional depth then acts as a cap, not a guarantee. A too-small budget rejects incomplete sets.
     * newGame:false explicitly reuses hash; it can change fixed-depth results with search order.
     * @param {string} fen
     * @param {{amount?: number, depth?: number, signal?: AbortSignal, limits?: PersonalitySearchLimits,
     * newGame?: boolean, timeoutMs?: number}} options
     */
    async search(fen, { amount = 8, depth, signal, limits, newGame = true, timeoutMs = this.settings.searchTimeoutMs } = {}) {
        signal?.throwIfAborted();
        integer(amount, 1, 256, 'amount');
        limits = validatePersonalitySearchLimits(limits);
        if(!limits) depth ??= 6;
        if(depth !== undefined) integer(depth, 1, 128, 'depth');
        integer(timeoutMs, 1, 600000, 'timeoutMs');
        if(typeof newGame !== 'boolean') throw new TypeError('newGame must be boolean.');
        if(typeof fen !== 'string' || /[\r\n]/.test(fen)) throw new TypeError('Invalid FEN.');
        const board = new Chess();
        if(!board.validate_fen(fen).valid || !board.load(fen)) throw new TypeError('Invalid FEN.');
        const pieces = board.board().flat().filter(Boolean);
        if(['w', 'b'].some(color => pieces.filter(piece => piece.type === 'k' && piece.color === color).length !== 1))
            throw new TypeError('Invalid FEN: each side requires exactly one king.');
        const legal = new Set(verboseMoves(board.fen()).map(move => move.from + move.to + (move.promotion || '')));
        if(amount > legal.size) throw new RangeError(`Requested ${amount} candidates but position has ${legal.size} legal moves.`);
        if(this.error) throw this.error;
        if(this.busy) throw new Error('An engine search is already running.');
        this.busy = true;
        const abort = () => this.fail(signal.reason ?? new DOMException('Stopped', 'AbortError'));
        signal?.addEventListener('abort', abort, { once: true });
        try {
            await this.ready;
            signal?.throwIfAborted();
            if(this.error) throw this.error;
            return await new Promise((resolve, reject) => {
                this.pending = { resolve, reject, amount, depth, limits, legal, depths: new Map(),
                    nodes:0, started:performance.now(),
                    timer: setTimeout(() => this.fail(new Error('Engine search timed out.')), timeoutMs) };
                try {
                    if(newGame) this.worker.postMessage('ucinewgame');
                    this.worker.postMessage(`setoption name MultiPV value ${amount}`);
                    this.worker.postMessage(`position fen ${fen}`);
                    const limit = limits?.movetimeMs !== undefined ? `movetime ${limits.movetimeMs}`
                        : limits ? `nodes ${limits.nodes}` : '';
                    this.worker.postMessage(`go${depth === undefined ? '' : ` depth ${depth}`}${limit ? ` ${limit}` : ''}`);
                } catch(error) { this.fail(error); }
            });
        } finally {
            signal?.removeEventListener('abort', abort);
            this.busy = false;
        }
    }

    fail(error) {
        if(this.error) return;
        this.error = error;
        clearTimeout(this.timer);
        this.initializing?.reject(error);
        this.initializing = null;
        if(this.pending) {
            clearTimeout(this.pending.timer);
            this.pending.reject(error);
            this.pending = null;
        }
        this.worker.terminate();
    }

    close() { this.fail(new DOMException('Stopped', 'AbortError')); }
}
