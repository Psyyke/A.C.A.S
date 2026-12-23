import PieceEvaluator from '../PieceEvaluator.js';
import { removeMetricShapes, reconcileMetricShapes } from './metricShapes.js';
import { createMetricShapes, createPieceEvalShapes, metricKeys } from './metricGeometry.js';

const STALE_PIECE_EVAL_CLEAR_MS = 2500;

function occupiedSquaresFromFen(fen) {
    if(!fen || typeof fen !== 'string') return null;
    const placement = fen.split(' ')[0]?.replace(/\[[^\]]*\]$/, '');
    if(!placement) return null;
    const ranks = placement.split('/');
    const squares = new Set();
    for(let row = 0; row < ranks.length; row++) {
        const rankNum = ranks.length - row;
        const line = ranks[row];
        let file = 0;
        for(let i = 0; i < line.length; i++) {
            const ch = line[i];
            if(ch >= '0' && ch <= '9') {
                let digits = ch;
                while(i + 1 < line.length && line[i + 1] >= '0' && line[i + 1] <= '9') digits += line[++i];
                file += Number(digits);
            } else if(ch === '+' || ch === '~') {
                continue;
            } else {
                squares.add(`${String.fromCharCode(97 + file)}${rankNum}`);
                file++;
            }
        }
    }
    return squares;
}

function pruneEmptyPieceEvalMarkings(drawer, markings, fen) {
    if(!markings?.length) return [];
    const occupied = occupiedSquaresFromFen(fen);
    if(!occupied) return markings;
    const kept = [];
    const removed = [];
    for(const marking of markings) {
        const sq = marking?.data?.shapeSquare;
        if(typeof sq === 'string' && !occupied.has(sq)) removed.push(marking);
        else kept.push(marking);
    }
    if(removed.length && drawer) removeMetricShapes(drawer, removed);
    return kept;
}

export default async function renderMetric(fen, profile = null, externalOnly = false) {
    if(profile && !this.pV?.[profile]) return;
    const metricProfileId = profile || 'global';
    const metricState = profile && this.pV?.[profile]
        ? this.pV[profile]
        : (this.metricState ??= { activeMetrics: [], activePieceEvalDisplays: [], publishedPieceEvals: [] });
    const isActiveState = () => profile ? this.pV?.[profile] === metricState : this.metricState === metricState;

    if(!externalOnly && this.learningMode) fen = this.displayFen;
    const liveFen = this.currentFen;
    const matchesPosition = () => this.currentFen === liveFen
        && (externalOnly ? this.currentFen : this.learningMode ? this.displayFen : this.currentFen) === fen;
    if(!matchesPosition()) return;
    const revisionKey = externalOnly ? 'externalMetricRevision' : 'metricRevision';
    const revision = metricState[revisionKey] = (metricState[revisionKey] || 0) + 1;
    const isCurrentPosition = () => metricState[revisionKey] === revision && matchesPosition();
    // Reuse the renderer without drawing live metrics over the review board.
    if(!externalOnly && this.learningMode && (fen !== liveFen || !this.learningReviewFen))
        renderMetric.call(this, liveFen, profile, true).catch(console.error);
    if(!externalOnly && this.learningMode && !this.learningReviewFen) {
        removeMetricShapes(this.BoardDrawer, metricState.activeMetrics);
        metricState.activeMetrics = [];
        removeMetricShapes(this.BoardDrawer, metricState.activePieceEvalDisplays);
        metricState.activePieceEvalDisplays = [];
        return;
    }

    const keys = metricKeys.map(key => this.configKeys[key]);
    const configProfile = profile || false;
    const values = this.getConfigValues
        ? await this.getConfigValues(keys, configProfile)
        : Object.fromEntries(await Promise.all(keys.map(async key => [key, await this.getConfigValue(key, configProfile)])));
    const settings = Object.fromEntries(metricKeys.map(key => [key, values[this.configKeys[key]]]));
    const { renderOnExternalSite, enableEveryPieceEvals } = settings;
    if(!isActiveState() || this.instanceClosed || !isCurrentPosition()) return;
    const publishMetrics = (markings = []) => {
        if(!externalOnly && this.learningMode && fen !== this.currentFen) return;
        if(!renderOnExternalSite && !metricState.metricsDisplayedExternally) return;
        const entries = renderOnExternalSite ? FORMAT_MOVE_OBJ_TO_EXTERNAL_SITE(markings) : [];
        // Empty arrays are ignored by the userscript.
        this.CommLink.commands.renderVisualsToSite(entries.length ? entries : [{ profileID: metricProfileId, category: 'metric' }]);
        metricState.metricsDisplayedExternally = Boolean(renderOnExternalSite && entries.length);
    };
    if(!enableEveryPieceEvals && isActiveState()) {
        clearTimeout(metricState.stalePieceEvalTimer);
        metricState.stalePieceEvalTimer = null;
        metricState.pieceEvalRequest = (metricState.pieceEvalRequest || 0) + 1;
        this.BoardPiecesEval?.cancelStaleRequests();
        if(!externalOnly) {
            removeMetricShapes(this.BoardDrawer, metricState.activePieceEvalDisplays);
            metricState.activePieceEvalDisplays = [];
        }
    }
    const enabled = metricKeys.some(key => !['renderSquareAsDots', 'renderVisionSide', 'renderOnExternalSite'].includes(key)
        && settings[key]);
    if(!enabled) {
        if(!externalOnly) {
            removeMetricShapes(this.BoardDrawer, metricState.activeMetrics);
            metricState.activeMetrics = [];
        }
        publishMetrics();
        return;
    }
    if(externalOnly && !renderOnExternalSite) {
        publishMetrics();
        return;
    }
    const playerColor = typeof this.getHumanPlayerColor === 'function'
        ? this.getHumanPlayerColor()
        : await this.getPlayerColor(profile);
    if(!isActiveState() || this.instanceClosed || !isCurrentPosition()) return;
    const BoardDrawer = this.BoardDrawer;
    if(!BoardDrawer) return;
    const firstProfile = Object.values(this.pV || {})[0];
    const variant = (profile && this.pV?.[profile]?.chessVariant) || this.activeVariant || firstProfile?.chessVariant || 'chess';
    const useChess960 = Boolean((profile && this.pV?.[profile]?.useChess960) || firstProfile?.useChess960);
    const addedMetrics = createMetricShapes({
        fen, playerColor, settings, variant,
        useChess960, squareSize: BoardDrawer.singleSquareSize, debug: this.debugLogsEnabled
    }).map(shape => CREATE_BOARD_DRAWER_MOVE_OBJ(null, shape, metricProfileId, 'metric'));

    if(!externalOnly) {
        const previous = metricState.activeMetrics || [];
        metricState.activeMetrics = reconcileMetricShapes(BoardDrawer, previous, addedMetrics);
        const changed = previous.length !== addedMetrics.length
            || addedMetrics.some((marking, index) => marking.elem !== previous[index]?.elem);
        if(changed && BoardDrawer.usePrepend && BoardDrawer.boardContainerElem) {
            for(const marking of metricState.activePieceEvalDisplays || []) {
                if(marking.elem) BoardDrawer.boardContainerElem.prepend(marking.elem);
            }
        }
    }
    if(!externalOnly && enableEveryPieceEvals && metricState.activePieceEvalDisplays?.length) {
        metricState.activePieceEvalDisplays = pruneEmptyPieceEvalMarkings(BoardDrawer, metricState.activePieceEvalDisplays, fen);
    }
    if(enableEveryPieceEvals && metricState.publishedPieceEvals?.length) {
        metricState.publishedPieceEvals = pruneEmptyPieceEvalMarkings(null, metricState.publishedPieceEvals, fen);
    }
    // The previous piece evals stay visible & published until the new ones are ready.
    publishMetrics(enableEveryPieceEvals ? [...addedMetrics, ...(metricState.publishedPieceEvals || [])] : addedMetrics);
    if(!enableEveryPieceEvals) return metricState.publishedPieceEvals = [];
    const addedPieceEvals = await renderPieceEvals.call(this, fen, metricState, metricProfileId, variant, useChess960,
        (profile && this.pV?.[profile]?.variantText) || firstProfile?.variantText, externalOnly, isCurrentPosition, isActiveState);
    if(!isActiveState() || this.instanceClosed || !isCurrentPosition()) return;
    metricState.publishedPieceEvals = addedPieceEvals;
    publishMetrics([...addedMetrics, ...addedPieceEvals]);
}

async function renderPieceEvals(fen, metricState, metricProfileId, chessVariant, useChess960, variantText, externalOnly, isMetricCurrent, isActiveState) {
    if(!fen || !isActiveState()) return [];
    const liveFen = this.currentFen;
    const isCurrentPosition = () => this.currentFen === liveFen
        && (externalOnly ? this.currentFen : this.learningMode ? this.displayFen : this.currentFen) === fen;
    if(!isActiveState() || this.instanceClosed || !isCurrentPosition() || !isMetricCurrent()) return [];
    const requestKey = externalOnly ? 'externalPieceEvalRequest' : 'pieceEvalRequest';
    const requestId = metricState[requestKey] = (metricState[requestKey] || 0) + 1;
    const isStale = () =>
        requestId !== metricState[requestKey] || !isActiveState()
        || this.instanceClosed || !isCurrentPosition() || !isMetricCurrent();
    if(isStale()) return [];
    if(!externalOnly) {
        clearTimeout(metricState.stalePieceEvalTimer);
        metricState.stalePieceEvalTimer = setTimeout(() => {
            if(isStale() || !this.BoardDrawer) return;
            removeMetricShapes(this.BoardDrawer, metricState.activePieceEvalDisplays);
            metricState.activePieceEvalDisplays = [];
            metricState.stalePieceEvalTimer = null;
        }, STALE_PIECE_EVAL_CLEAR_MS);
    }
    this.BoardPiecesEval?.cancelStaleRequests();
    if(!this.BoardPiecesEval) this.BoardPiecesEval = new PieceEvaluator(fen);
    this.BoardPiecesEval.fen = fen;
    return await new Promise(resolve => {
        this.BoardPiecesEval.eval(values => {
            if(!externalOnly && requestId === metricState[requestKey]) {
                clearTimeout(metricState.stalePieceEvalTimer);
                metricState.stalePieceEvalTimer = null;
            }
            if(isStale() || !this.BoardDrawer) {
                resolve([]);
                return;
            }
            const addedDisplays = createPieceEvalShapes(values)
                .map(shape => CREATE_BOARD_DRAWER_MOVE_OBJ(null, shape, metricProfileId, 'metric'));
            if(!externalOnly)
                metricState.activePieceEvalDisplays = reconcileMetricShapes(this.BoardDrawer,
                    metricState.activePieceEvalDisplays || [], addedDisplays);
            resolve(addedDisplays);
        }, { fen, chessVariant, useChess960, variantText, isCurrent: () => !isStale() })
            .catch(error => {
                if(!externalOnly && requestId === metricState[requestKey]) {
                    clearTimeout(metricState.stalePieceEvalTimer);
                    metricState.stalePieceEvalTimer = null;
                    if(!isStale() && this.BoardDrawer) {
                        removeMetricShapes(this.BoardDrawer, metricState.activePieceEvalDisplays);
                        metricState.activePieceEvalDisplays = [];
                    }
                }
                console.warn('[PieceEvaluator] Could not render contributions:', error);
                resolve([]);
            });
    });
}
