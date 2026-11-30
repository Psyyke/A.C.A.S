import { Chess } from '../../app/assets/engines/libraries/chessjs/chess.js';
import { blendMoves } from '../../app/assets/engines/Fusion/blend.js';
import { moveFeatures } from '../../app/assets/engines/Fusion/personality.js';
import { defaultOptions, setOption } from '../../app/assets/engines/Fusion/options.js';
import { PersonalityEngine } from '../../app/assets/js/personality/engine.js';
import { verboseMoves } from '../../app/assets/engines/pena-v2/binprop-chess.js';

export function prepareFusionPosition(position, policy) {
    const legal = new Map(new Chess(position.fen).moves({ verbose:true }).map(move =>
        [move.from + move.to + (move.promotion || ''), move]));
    return { fen:position.fen, legal, features:moveFeatures(position.fen, legal),
        policy:Object.fromEntries(policy), candidates:new Map(position.candidates.map(candidate =>
            [candidate.code, { ...candidate, move:candidate.code, pv:candidate.pv || [candidate.code] }])) };
}

export function rankFusionPosition(position, options) {
    return blendMoves({ ...position, options, personalStyle:{} }, false).map(candidate =>
        ({ code:candidate.move, cp:candidate.cp ?? null, mate:candidate.mate ?? null,
            policy:candidate.probability, maiaFallback:Boolean(candidate.maiaFallback) }));
}

// Reuses the same backend and blending function as native Fusion, with deterministic identity settings.
export class PersonalityFusion {
    constructor({ provider = 'wasm', options = {} } = {}) {
        this.options = { ...defaultOptions(), 'Personal Variation':0, Randomness:0 };
        for(const [name, value] of Object.entries(options)) {
            if(!setOption(this.options, `setoption name ${name} value ${value}`)) throw new Error(`Invalid Fusion setting: ${name}`);
        }
        if(this.options['Personal Variation'] !== 0 || this.options.Randomness !== 0)
            throw new Error('BookSmith Fusion comparisons require deterministic identity settings.');
        this.stockfish = new PersonalityEngine({ engine:'stockfish-18-lite-single', hashMb:this.options.Hash });
        this.neural = null;
        this.closed = false;
        this.ready = import('./personalityMaia.js').then(({ PersonalityMaia }) => {
            if(this.closed) throw new DOMException('Stopped', 'AbortError');
            return this.neural = new PersonalityMaia({ provider, elo:this.options.UCI_Elo });
        });
        this.ready.catch(() => {});
    }

    async search(fen, { amount = 16, depth = 5, signal, newGame = true } = {}) {
        signal?.throwIfAborted();
        const neural = await this.ready;
        const count = Math.min(verboseMoves(fen).length, Math.max(amount, this.options['Candidate Moves']));
        const [candidates, [policy]] = await Promise.all([
            this.stockfish.search(fen, { amount:count, depth, newGame, signal }),
            neural.policies([{ fen, policyHistory:[fen] }], {
                elo:this.options.UCI_Elo, eloOpponent:this.options.Enemy_Elo, signal
            })
        ]);
        const ranked = rankFusionPosition(prepareFusionPosition({ fen, candidates }, policy), this.options).slice(0, amount);
        if(!ranked.length) throw new Error('Fusion returned no mixed candidates.');
        return ranked;
    }

    close() { this.closed = true; this.stockfish.close(); this.neural?.close(); }
}
