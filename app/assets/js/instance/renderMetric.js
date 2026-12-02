import PieceEvaluator from '../PieceEvaluator.js';
import { removeMetricShapes, reconcileMetricShapes } from './metricShapes.js';
import { createMetricShapes, createPieceEvalShapes, metricKeys } from './metricGeometry.js';

export default async function renderMetric(fen, profile, externalOnly = false) {
    if(!this.pV[profile]) return;
    const profileVariables = this.pV[profile];
    if(!externalOnly && this.learningMode) fen = this.displayFen;
    const liveFen = this.currentFen;
    const matchesPosition = () => this.currentFen === liveFen
        && (externalOnly ? this.currentFen : this.learningMode ? this.displayFen : this.currentFen) === fen;
    if(!matchesPosition()) return;
    const revisionKey = externalOnly ? 'externalMetricRevision' : 'metricRevision';
    const revision = profileVariables[revisionKey] = (profileVariables[revisionKey] || 0) + 1;
    const isCurrentPosition = () => profileVariables[revisionKey] === revision && matchesPosition();
    // Reuse the renderer without drawing live metrics over the review board.
    if(!externalOnly && this.learningMode && (fen !== liveFen || !this.learningReviewFen))
        renderMetric.call(this, liveFen, profile, true).catch(console.error);
    if(!externalOnly && this.learningMode && !this.learningReviewFen) {
        removeMetricShapes(this.BoardDrawer, profileVariables.activeMetrics);
        profileVariables.activeMetrics = [];
        removeMetricShapes(this.BoardDrawer, profileVariables.activePieceEvalDisplays);
        profileVariables.activePieceEvalDisplays = [];
        return;
    }

    const keys = metricKeys.map(key => this.configKeys[key]);
    const values = this.getConfigValues
        ? await this.getConfigValues(keys, profile)
        : Object.fromEntries(await Promise.all(keys.map(async key => [key, await this.getConfigValue(key, profile)])));
    const settings = Object.fromEntries(metricKeys.map(key => [key, values[this.configKeys[key]]]));
    const { renderOnExternalSite, enableEveryPieceEvals } = settings;
    if(this.pV[profile] !== profileVariables || this.instanceClosed || !isCurrentPosition()) return;
    const publishMetrics = (markings = []) => {
        if(!externalOnly && this.learningMode && fen !== this.currentFen) return;
        if(!renderOnExternalSite && !profileVariables.metricsDisplayedExternally) return;
        const entries = renderOnExternalSite ? FORMAT_MOVE_OBJ_TO_EXTERNAL_SITE(markings) : [];
        // Empty arrays are ignored by the userscript.
        this.CommLink.commands.renderVisualsToSite(entries.length ? entries : [{ profileID: profile, category: 'metric' }]);
        profileVariables.metricsDisplayedExternally = Boolean(renderOnExternalSite && entries.length);
    };
    if(!enableEveryPieceEvals && this.pV[profile]) {
        profileVariables.pieceEvalRequest = (profileVariables.pieceEvalRequest || 0) + 1;
        this.BoardPiecesEval?.cancelStaleRequests();
        if(!externalOnly) {
            removeMetricShapes(this.BoardDrawer, profileVariables.activePieceEvalDisplays);
            profileVariables.activePieceEvalDisplays = [];
        }
    }
    const enabled = metricKeys.some(key => !['renderSquareAsDots', 'renderVisionSide', 'renderOnExternalSite'].includes(key)
        && settings[key]);
    if(!enabled) {
        if(!externalOnly) {
            removeMetricShapes(this.BoardDrawer, profileVariables.activeMetrics);
            profileVariables.activeMetrics = [];
        }
        publishMetrics();
        return;
    }
    if(externalOnly && !renderOnExternalSite) {
        publishMetrics();
        return;
    }
    const playerColor = await this.getPlayerColor(profile);
    if(this.pV[profile] !== profileVariables || this.instanceClosed || !isCurrentPosition()) return;
    const BoardDrawer = this.BoardDrawer;
    if(!BoardDrawer) return;
    const addedMetrics = createMetricShapes({
        fen, playerColor, settings, variant: profileVariables.chessVariant || this.activeVariant,
        useChess960: profileVariables.useChess960, squareSize: BoardDrawer.singleSquareSize, debug: this.debugLogsEnabled
    }).map(shape => CREATE_BOARD_DRAWER_MOVE_OBJ(null, shape, profile, 'metric'));

    if(!externalOnly) {
        const previous = profileVariables.activeMetrics || [];
        profileVariables.activeMetrics = reconcileMetricShapes(BoardDrawer, previous, addedMetrics);
        const changed = previous.length !== addedMetrics.length
            || addedMetrics.some((marking, index) => marking.elem !== previous[index]?.elem);
        if(changed && BoardDrawer.usePrepend && BoardDrawer.boardContainerElem) {
            for(const marking of profileVariables.activePieceEvalDisplays || []) {
                if(marking.elem) BoardDrawer.boardContainerElem.prepend(marking.elem);
            }
        }
    }
    // The previous piece evals stay published until the new ones are ready.
    publishMetrics(enableEveryPieceEvals ? [...addedMetrics, ...(profileVariables.publishedPieceEvals || [])] : addedMetrics);
    if(!enableEveryPieceEvals) return profileVariables.publishedPieceEvals = [];
    const addedPieceEvals = await renderPieceEvals.call(this, fen, profile, externalOnly, isCurrentPosition);
    if(this.pV[profile] !== profileVariables || this.instanceClosed || !isCurrentPosition()) return;
    profileVariables.publishedPieceEvals = addedPieceEvals;
    publishMetrics([...addedMetrics, ...addedPieceEvals]);
}

async function renderPieceEvals(fen, profile, externalOnly, isMetricCurrent) {
    if(!fen || !this.pV[profile]) return [];
    const profileVariables = this.pV[profile];
    const liveFen = this.currentFen;
    const isCurrentPosition = () => this.currentFen === liveFen
        && (externalOnly ? this.currentFen : this.learningMode ? this.displayFen : this.currentFen) === fen;
    if(this.pV[profile] !== profileVariables || this.instanceClosed || !isCurrentPosition() || !isMetricCurrent()) return [];
    const requestKey = externalOnly ? 'externalPieceEvalRequest' : 'pieceEvalRequest';
    const requestId = profileVariables[requestKey] = (profileVariables[requestKey] || 0) + 1;
    const isStale = () =>
        requestId !== profileVariables[requestKey] || this.pV[profile] !== profileVariables
        || this.instanceClosed || !isCurrentPosition() || !isMetricCurrent();
    if(isStale()) return [];
    this.BoardPiecesEval?.cancelStaleRequests();
    if(!this.BoardPiecesEval) this.BoardPiecesEval = new PieceEvaluator(fen);
    this.BoardPiecesEval.fen = fen;
    return await new Promise(resolve => {
        this.BoardPiecesEval.eval(values => {
            if(isStale() || !this.pV[profile] || !this.BoardDrawer) {
                resolve([]);
                return;
            }
            const addedDisplays = createPieceEvalShapes(values)
                .map(shape => CREATE_BOARD_DRAWER_MOVE_OBJ(null, shape, profile, 'metric'));
            if(!externalOnly)
                profileVariables.activePieceEvalDisplays = reconcileMetricShapes(this.BoardDrawer,
                    profileVariables.activePieceEvalDisplays || [], addedDisplays);
            resolve(addedDisplays);
        }, { fen, chessVariant: profileVariables.chessVariant || this.activeVariant,
            useChess960: profileVariables.useChess960, variantText: profileVariables.variantText, isCurrent: () => !isStale() })
            .catch(error => {
                console.warn('[PieceEvaluator] Could not render contributions:', error);
                resolve([]);
            });
    });
}
