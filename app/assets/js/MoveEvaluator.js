import FairyAnalysis from './FairyAnalysis.js';
import { variantConfig } from './misc/variantPosition.js';
import MoveGrader from './misc/moveGrade.js';

// Compare best and played moves at the same root/depth, from the mover's side.
export default class MoveEvaluator extends FairyAnalysis {
    constructor(loadEngine = true, engineType) {
        super(loadEngine, engineType);
        this.searchDepth = 12;
        Object.assign(this, new MoveGrader());
    }

    async evaluateJob(job) {
        const transition = job.transition || await this.resolveTransition(job, job.postFen, job.hint);

        if(!transition || job.cancelled) return null;

        const moves = transition.moves;
        const move = transition.selected.uci;
        // A warm transposition table changes fixed-depth results, so every review
        // starts clean. Otherwise the answer depends on which moves were searched before.
        this.uci('ucinewgame');
        await this.query(['isready']);
        if(job.cancelled) return null;
        const baseline = await this.search(job, job.depth, moves, Math.min(2, moves.length));

        if(job.cancelled) return null;

        let depth = Math.max(...baseline.iterations.keys());
        let lines = baseline.iterations.get(depth);
        let played = lines.find(line => line.move === move), restricted = null;

        if(!played) {
            restricted = await this.search(job, depth, [move], 1);

            if(job.cancelled) return null;

            const common = [...restricted.iterations.keys()].filter(value => baseline.iterations.has(value));

            if(!common.length) return null;

            depth = Math.max(...common);
            lines = baseline.iterations.get(depth);
            played = restricted.iterations.get(depth)[0];
        }

        const result = this.compare(lines[0], played, moves.length === 1, lines[1]);
        const recent = [...baseline.iterations.keys()].filter(value => value <= depth && value >= depth - 2).map(value => {
            const candidates = baseline.iterations.get(value);
            const selected = candidates.find(line => line.move === move) || restricted?.iterations.get(value)?.[0];
            return selected ? this.compare(candidates[0], selected, moves.length === 1, candidates[1]) : null;
        }).filter(Boolean);
        const gradeChanged = recent.some(comparison => comparison.category !== result.category || result.critical && !comparison.critical);
        const spread = Math.max(...recent.map(comparison => comparison.qualityLoss)) - Math.min(...recent.map(comparison => comparison.qualityLoss));
        const conflict = lines[0].cp !== null && played.cp !== null && played.cp > lines[0].cp + 15;
        const provisional = !result.forced && (depth < 8 || recent.length < 2 || gradeChanged || spread >= 2 || conflict);
        const uncertainty = result.forced ? '' : depth < 8 ? 'Shallow search.' : conflict ? 'Search scores disagree.'
            : gradeChanged || spread >= 2 ? 'Recent depths disagree.' : recent.length < 2 ? 'No stable depth comparison.' : '';
        const bestMove = await this.describeMoveWithSan(job, result.best.move, moves);

        if(job.cancelled) return null;

        return { ...result, move, fen: job.fen, requestedDepth: job.depth, provisional, uncertainty,
            recent: recent.map(({ best, played, cpLoss }) => ({ best, played, cpLoss })),
            selected: transition.selected, chessVariant: job.variant,
            bestLine: bestMove.san,
            playedLine: transition.selected.san,
            bestPv: result.best.pv.join(' '), playedPv: result.played.pv.join(' ') };
    }

    // Plain MultiPV search for Pena's chat notes. Lines come back best first from the mover's side.
    lines(fen, { depth = this.searchDepth, multipv = 1, moves = null, isCurrent } = {}) {
        const key = `lines|${fen}|${depth}|${multipv}|${moves?.join(' ') || ''}`;
        const pending = this.enqueue(key, { fen, depth, isCurrent }, async job => {
            this.uci('ucinewgame');
            await this.query(['isready']);
            if(job.cancelled) return null;
            const result = await this.search(job, depth, moves, multipv);
            const deepest = Math.max(...result.iterations.keys());
            return result.iterations.get(deepest).map(line => ({ move: line.move, pv: line.pv, depth: line.depth,
                score: { cp: line.cp, mate: line.mate } }));
        });
        const job = this.inFlight.get(key);
        return pending.then(result => {
            // A cancelled search must not look like a position without moves.
            if(!result) {
                if(job?.cancelled || this.terminated || isCurrent && !isCurrent())
                    throw new DOMException('Analysis cancelled', 'AbortError');
                throw new Error('Analysis unavailable');
            }
            return result;
        });
    }

    eval(moveObj, config = {}, callback) {
        const context = variantConfig(config);
        const depth = Math.max(1, Math.min(99, Math.floor(Number(config.depth) || this.searchDepth)));
        const key = `rating|${context.variant}|${context.useChess960}|${config.fen}|${config.postFen}|${depth}|${moveObj.join('')}`;
        return this.enqueue(key, { ...config, depth, hint: moveObj }, job => this.evaluateJob(job)).then(result => {
            if(result && typeof callback === 'function') callback(result);
            return result;
        });
    }
}

for(const name of Object.getOwnPropertyNames(MoveGrader.prototype))
    if(name !== 'constructor') MoveEvaluator.prototype[name] = MoveGrader.prototype[name];
