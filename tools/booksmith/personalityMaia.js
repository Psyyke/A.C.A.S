import MaiaEngine from '../../app/assets/engines/Maia3/maiaEngine.js';
import { maiaValueToCp } from '../../app/assets/engines/maiaEvaluation.js';

export class PersonalityMaia {
    constructor({ provider = 'wasm', batchSize = 32, elo = 1500 } = {}) {
        if(!['wasm', 'webgpu'].includes(provider) || !Number.isInteger(batchSize) || batchSize < 1 || batchSize > 128
            || !Number.isFinite(elo) || elo < 600 || elo > 3200)
            throw new Error('Invalid Maia comparison settings.');
        this.batchSize = batchSize;
        this.elo = elo;
        this.policyEngine = true;
        this.cache = new Map();
        this.values = new Map();
        this.engine = new MaiaEngine({ provider, onMessage() {} });
    }

    async predict(positions, options = {}) {
        return (await this.policies(positions, options)).map(policy => policy[0][0]);
    }

    // Full move policies, sorted by probability, as [uci, probability] pairs.
    async policies(positions, { elo = 1500, eloOpponent = elo, signal, onProgress = () => {} } = {}) {
        if(![elo, eloOpponent].every(value => Number.isFinite(value) && value >= 600 && value <= 3200))
            throw new Error('Choose Maia Elo values from 600 to 3200.');
        const abort = () => this.engine.maia.dispose(signal.reason ?? new DOMException('Stopped', 'AbortError'));
        signal?.throwIfAborted();
        signal?.addEventListener('abort', abort, { once:true });
        const moves = new Array(positions.length), missing = new Map();
        const keyOf = position => this.key(position, elo, eloOpponent);
        positions.forEach((position, index) => {
            const key = keyOf(position);
            if(this.cache.has(key)) moves[index] = this.cache.get(key);
            else if(missing.has(key)) missing.get(key).indexes.push(index);
            else missing.set(key, { position, key, indexes:[index] });
        });
        const pending = [...missing.values()];
        let completed = positions.length - pending.reduce((sum, entry) => sum + entry.indexes.length, 0);
        try {
            for(let start = 0; start < pending.length; start += this.batchSize) {
                signal?.throwIfAborted();
                const entries = pending.slice(start, start + this.batchSize), batch = entries.map(entry => entry.position);
                let timer;
                const { result:results } = await Promise.race([
                    this.engine.evaluateBatch(batch.map(position => position.fen), batch.map(() => elo), batch.map(() => eloOpponent),
                        batch.map(position => position.policyHistory)),
                    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Maia 3 comparison timed out.')), 60000); })
                ]).finally(() => clearTimeout(timer));
                if(results.length !== batch.length) throw new Error('Maia 3 returned an incomplete comparison.');
                for(const [index, result] of results.entries()) {
                    const policy = Object.entries(result.policy);
                    if(!policy.length || policy.some(([move, probability]) => !/^[a-h][1-8][a-h][1-8][nbrq]?$/.test(move)
                        || !Number.isFinite(probability) || probability < 0 || probability > 1))
                        throw new Error('Maia 3 returned an invalid move policy.');
                    policy.sort((a, b) => b[1] - a[1]);
                    const entry = entries[index];
                    this.cache.set(entry.key, policy);
                    this.values.set(entry.key, result.value);
                    if(this.cache.size > 12000) {
                        const oldest = this.cache.keys().next().value;
                        this.cache.delete(oldest); this.values.delete(oldest);
                    }
                    for(const destination of entry.indexes) moves[destination] = policy;
                    completed += entry.indexes.length;
                }
                onProgress({ stage:'Comparing Maia 3', completed, total:positions.length });
            }
            if(!pending.length) onProgress({ stage:'Comparing Maia 3', completed, total:positions.length });
        } finally {
            signal?.removeEventListener('abort', abort);
        }
        return moves.map(policy => policy.map(entry => [...entry]));
    }

    key(position, elo, eloOpponent = elo) { return JSON.stringify([position.fen, elo, eloOpponent, position.policyHistory]); }

    async search(fen, { amount = 16, signal, history = [] } = {}) {
        if(!Number.isInteger(amount) || amount < 1 || amount > 256) throw new Error('Invalid Maia candidate count.');
        const position = { fen, policyHistory:[fen, ...history.slice(-7).reverse()] };
        const [policy] = await this.policies([position], { elo:this.elo, signal });
        const value = this.values.get(this.key(position, this.elo));
        const cp = maiaValueToCp(fen.split(' ')[1] === 'b' ? 1 - value : value);
        return policy.slice(0, amount).map(([code, probability]) => ({ code, cp, mate:null, policy:probability }));
    }

    close() { this.cache.clear(); this.values.clear(); this.engine.maia.dispose(); }
}
