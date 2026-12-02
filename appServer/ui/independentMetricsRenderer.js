let revision = 0;
let evaluator;
const api = window.independentMetricsAPI;
const sendError = (error, taskRevision = revision) => api.result({
    revision: taskRevision, error: String(error?.message || error), done: true
});

window.addEventListener('error', event => sendError(event.error || event.message));
window.addEventListener('unhandledrejection', event => sendError(event.reason));

try {
    const { createMetricShapes, createPieceEvalShapes } = await import('./app/assets/js/instance/metricGeometry.js');
    const { createTacticalShapes } = await import('./app/assets/js/instance/tacticalVision.js');
    const { default: PieceEvaluator } = await import('./app/assets/js/PieceEvaluator.js');

    // FairyAnalysis deliberately degrades failures to an empty result in the web
    // GUI. This isolated lane must also tell the independent host why it failed.
    class ReportingPieceEvaluator extends PieceEvaluator {
        async configure(job) {
            try { return await super.configure(job); }
            catch(error) { this.failure = error; throw error; }
        }
        enqueue(key, config, execute) {
            return super.enqueue(key, config, async job => {
                try { return await execute(job); }
                catch(error) { if(!job.cancelled) this.failure = error; throw error; }
            }).then(result => {
                if(result === null && config.isCurrent())
                    throw this.failure || new Error('Fairy piece contribution analysis is unavailable.');
                return result;
            });
        }
    }

    const overlayShapes = shapes => shapes.map((shape, index) => ({
        id: 1000000 + index, type: shape.shapeType, positions: shape.shapeSquare,
        config: shape.shapeConfig, display: '', animations: [], persist: true,
        ...(shape.pixelArt ? { pixelArt: shape.pixelArt } : {}),
        ...(shape.hoverSquare ? { hoverSquare: shape.hoverSquare } : {}),
        ...(shape.title ? { title: shape.title, ariaLabel: shape.ariaLabel } : {})
    }));

    api.onRequest(async message => {
        revision = message.revision;
        evaluator?.cancelStaleRequests();
        if(message.cancel) return;
        const taskRevision = revision;
        const isCurrent = () => revision === taskRevision;
        try {
            const input = message.input;
            const attackShapes = [...createMetricShapes(input), ...createTacticalShapes(input)];
            api.result({ revision: taskRevision, shapes: overlayShapes(attackShapes),
                done: !input.settings.enableEveryPieceEvals });
            if(!input.settings.enableEveryPieceEvals) return;
            if(!crossOriginIsolated || typeof SharedArrayBuffer === 'undefined')
                throw new Error('Independent piece contributions require cross-origin-isolated SharedArrayBuffer support.');
            evaluator ??= new ReportingPieceEvaluator(input.fen);
            evaluator.failure = null;
            await evaluator.readyPromise;
            if(!isCurrent()) return;
            const values = await evaluator.eval(null, {
                fen: input.fen, chessVariant: input.variant, useChess960: input.useChess960,
                variantText: input.variantText, isCurrent
            });
            if(!isCurrent()) return;
            if(evaluator.failure) throw evaluator.failure;
            api.result({ revision: taskRevision,
                shapes: overlayShapes([...attackShapes, ...createPieceEvalShapes(values)]), done: true });
        } catch(error) { if(isCurrent()) sendError(error, taskRevision); }
    });
    api.result({ ready: true });
} catch(error) { sendError(error); }
