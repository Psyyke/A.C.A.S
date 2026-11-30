// Pure move grading, shared by MoveEvaluator and DOM-free code such as the personality estimator.
export default class MoveGrader {
    constructor() {
        this.resultLabels = [
            'Neutral', 'Inaccuracy', 'Mistake', 'Blunder', 'Catastrophic',
            'Good Move', 'Excellent', 'Best Move', 'Weak Move'
        ];
        this.resultEmojis = [
            '⚪', '❔', '❓', '⭕', '💀',
            '👍', '💎', '🤖', '😬'
        ];
        this.ratingBands = [
            { limit: 0.75, maxCpLoss: 10, category: 6, reason: 'Nearly matches the best move.' },
            { limit: 1.75, maxCpLoss: 25, category: 5, reason: 'Close to the best move.' },
            { limit: 3, category: 0, reason: 'Playable, but less precise.' },
            { limit: 5, category: 8, reason: 'A small concession.' },
            { limit: 10, category: 1, reason: 'Loses ground.' },
            { limit: 20, category: 2, reason: 'Avoidable loss.' },
            { limit: 35, category: 3, reason: 'Serious loss.' },
            { limit: Infinity, category: 4, reason: 'Throws away the position.' }
        ];
    }

    winningChances(score) {
        if(score.mate !== null) return score.mate > 0 ? 100 : 0;

        return 100 / (1 + Math.exp(-0.00368208 * Math.max(-4000, Math.min(4000, score.cp))));
    }

    expectedScore(score) {
        if(score.mate !== null) return score.mate > 0 ? 100 : 0;

        const total = score.wdl?.reduce((sum, value) => sum + value, 0);

        return total > 0 ? 100 * (score.wdl[0] + score.wdl[1] / 2) / total : null;
    }

    measureLoss(best, played) {
        const winningChanceLoss = Math.max(0, this.winningChances(best) - this.winningChances(played));
        const bestExpected = this.expectedScore(best), playedExpected = this.expectedScore(played);
        const expectedScoreLoss = bestExpected !== null && playedExpected !== null ? Math.max(0, bestExpected - playedExpected) : 0;
        const loss = Math.max(winningChanceLoss, expectedScoreLoss);
        const cpLoss = best.cp !== null && played.cp !== null ? Math.max(0, best.cp - played.cp) : null;
        const scaledCpLoss = cpLoss === null ? 0 : cpLoss / (1 + Math.min(Math.abs(best.cp), 2000) / 400);
        const baseLoss = Math.max(winningChanceLoss, scaledCpLoss / 12.5);
        const qualityLoss = Math.max(baseLoss, Math.min(expectedScoreLoss, baseLoss * 1.25));

        return { cpLoss, scaledCpLoss, winningChanceLoss, expectedScoreLoss, loss, qualityLoss };
    }

    meetsBestEvaluation(best, played) {
        if(best.mate != null || played.mate != null) {
            if(Number.isFinite(best.mate) && Number.isFinite(played.mate)) {
                if((best.mate > 0) !== (played.mate > 0)) return played.mate > 0;
                // Win sooner, or delay a forced loss (mate 0 is an immediate loss).
                return played.mate <= best.mate;
            }
            if(Number.isFinite(played.mate) && best.mate == null && Number.isFinite(best.cp))
                return played.mate > 0;
            return Number.isFinite(best.mate) && best.mate <= 0
                && played.mate == null && Number.isFinite(played.cp);
        }

        return Number.isFinite(best.cp) && Number.isFinite(played.cp) && played.cp >= best.cp;
    }

    compare(best, played, forced, runnerUp = null) {
        const metrics = this.measureLoss(best, played);
        const { cpLoss, loss, qualityLoss } = metrics;
        const band = this.ratingBands.find(band => qualityLoss < band.limit
            && (band.maxCpLoss === undefined || cpLoss !== null && cpLoss <= band.maxCpLoss));
        const alternativeLoss = runnerUp ? this.measureLoss(best, runnerUp).qualityLoss : null;
        const avoidsMate = runnerUp && runnerUp.mate !== null && runnerUp.mate <= 0 && (best.mate === null || best.mate > 0);
        const keepsMate = best.mate > 0 && runnerUp && !(runnerUp.mate > 0);
        const critical = best.move === played.move && Boolean(runnerUp) && (avoidsMate || keepsMate || alternativeLoss >= 10);
        let category, reason, beatsEngine = false;
        if(forced) {
            category = 0;
            reason = 'Only legal move.';
        } else if(best.move === played.move) {
            category = 7;
            reason = avoidsMate ? 'Only move that avoids forced mate.' : keepsMate ? 'Only move that keeps forced mate.'
                : critical ? 'Only move that avoids a major concession.' : 'Engine’s top choice.';
        } else if(this.meetsBestEvaluation(best, played)) {
            category = 7;
            beatsEngine = true;
            reason = 'Matches or exceeds the best recorded evaluation.';
        } else if(played.mate !== null && played.mate <= 0 && (best.mate === null || best.mate > 0)) {
            category = loss >= 35 ? 4 : best.cp !== null && best.cp < -700 ? 2 : 3;
            reason = 'Allows forced mate.';
        } else if(best.mate > 0 && !(played.mate > 0)) {
            const stillWinning = played.cp !== null && played.cp >= 700;
            category = stillWinning ? 8 : loss >= 35 ? 4 : loss >= 10 ? 3 : 2;
            reason = stillWinning ? 'Still winning, but misses mate.' : 'Misses forced mate.';
        } else if(best.mate > 0 && played.mate > 0) {
            const extraMoves = Math.max(0, played.mate - best.mate);
            category = extraMoves <= 2 ? 6 : 5;
            reason = extraMoves ? `Keeps mate; ${extraMoves} moves slower.` : 'Keeps forced mate.';
        } else if(best.mate !== null && best.mate <= 0 && played.mate !== null && played.mate <= 0) {
            const fasterBy = Math.max(0, Math.abs(best.mate) - Math.abs(played.mate));
            category = fasterBy >= Math.max(4, Math.ceil(Math.abs(best.mate) / 2)) ? 1 : fasterBy >= 2 ? 8 : 0;
            reason = fasterBy >= 2 ? `Allows mate ${fasterBy} moves sooner.` : 'Mate was already forced.';
        } else {
            category = band.category;
            reason = band.reason;
            if(category === 4 && (cpLoss === null || cpLoss < 300 || loss < 35)) { category = 3; reason = 'Serious loss.'; }
        }
        return { category, label: forced ? 'Forced Move' : this.resultLabels[category], emoji: this.resultEmojis[category],
            cp: cpLoss === null ? null : -cpLoss, ...metrics, alternativeLoss, critical, beatsEngine,
            best, played, bestMove: best.move, depth: Math.min(best.depth, played.depth), forced, reason };
    }
}
