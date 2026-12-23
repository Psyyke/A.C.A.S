import { updatePipData, resetPipHints, updatePipFeedback, updatePipOpening, updatePipEvaluation } from '../gui/pip.js';
import { setDynamicSettingsContext } from '../gui/dynamicSettings.js';
import { recordUniquePosition } from '../gui/stats.js';
import { logActivity } from '../misc/activityLog.js';
import { evaluationForPlayer, lineEvaluation } from '../misc/evaluation.js';
import { prepareFeedbackPosition, renderLearningFeedback, syncFeedbackContainerState } from './renderFeedback.js';
import { annotateOpponentMove } from './annotate.js';
import { getHintSettings, filterHintMoves } from '../misc/learningHints.js';
import { getVariantPgn } from '../misc/moveNotation.js';
import { variantConfig, getAmazonsShot } from '../misc/variantPosition.js';
import MoveEvaluator from '../MoveEvaluator.js';
import { getMoveWarning as classifyMoveWarning, moveSelection } from '../misc/moveSelection.js';
import { computeArrowScale, getArrowStyle, moveArrowConfig } from '../misc/arrowStyle.js';

const moveEvaluator = new MoveEvaluator(false);
const WARNING_TYPES = ['mistake', 'blunder', 'miss'];

function getMoveWarning(best, move) {
    return classifyMoveWarning(best, move, (bestScore, moveScore) =>
        moveEvaluator.compare(bestScore, moveScore, false));
}

function getHintSquareShape(square, color, opacity, isDestination = false) {
    const isBoardSquare = /^[a-z]\d+$/.test(square);
    if(!isBoardSquare) return null;
    const destinationStyle = isDestination ? 'filter:brightness(1.5); stroke-dasharray:4 4; ' : '';
    return { shapeType: 'rectangle', shapeSquare: square,
        shapeConfig: { style: `${destinationStyle}opacity:${opacity}; stroke-width:0.5%; stroke:black; rx:2; ry:2; fill:${color};` } };
}

function getDropShape(from, to, color, opacity) {
    if(!/^[a-zA-Z]@$/.test(from) || !/^[a-z]\d+$/.test(to)) return null;
    return { shapeType: 'text', shapeSquare: to,
        shapeConfig: { text: `${from[0].toUpperCase()}@`, size: 1.3, position: [0, 0],
            style: `fill:${color}; opacity:${opacity}; font-family:Arial,sans-serif; font-weight:900; stroke:black; stroke-width:0.06em; paint-order:stroke;` } };
}

function getShotShapes(shot, color, opacity, scale, filledSquares = false) {
    if(!shot) return [];
    const style = `fill:${color}; opacity:${opacity}; stroke:black; stroke-width:0.5%;`;
    const path = filledSquares ? getHintSquareShape(shot.to, color, opacity, true) : {
        shapeType: 'arrow', shapeSquare: [shot.from, shot.to],
        shapeConfig: { style: `${style} stroke-dasharray:3 3;`, lineWidth: 12 * scale,
            arrowheadWidth: 40 * scale, arrowheadHeight: 35 * scale, startOffset: 20 }
    };
    return [path, {
        shapeType: 'text', shapeSquare: shot.to,
        shapeConfig: { text: '×', size: 1.1, position: [0, 0],
            style: `${style} font-family:Arial,sans-serif; font-weight:900; paint-order:stroke;` }
    }].filter(Boolean).map(shape => ({ ...shape, isFuture: true }));
}

export default class Interface {
    constructor(instance) {
        this.AcasInstance = instance;
        this.getMoveWarning = getMoveWarning;
    }

    getBookMoveVisualSettings(move, index, movesForProfile, color, opacity, detail = 'full') {
        if(!move?.from || !move?.to) return null;

        const isPartialHint = detail !== 'full';
        if(isPartialHint) return getHintSquareShape(detail === 'piece' ? move.from : move.to, color, opacity, detail === 'destination');
        if(/^[a-zA-Z]@$/.test(move.from)) return getDropShape(move.from, move.to, color, opacity);

        const scale = computeArrowScale(index, movesForProfile.length);

        return {
            shapeType: 'arrow',
            shapeSquare: [move.from, move.to],
            shapeConfig: moveArrowConfig('book', color, opacity, scale)
        };
    }

    buildBookMoveShape(move, index, movesForProfile, profileName, color, opacity, detail) {
        const visual = this.getBookMoveVisualSettings(move, index, movesForProfile, color, opacity, detail);

        if(!visual) return null;

        const { shapeType, shapeSquare, shapeConfig } = visual;
        const elem = this.AcasInstance.BoardDrawer.createShape(shapeType, shapeSquare, shapeConfig);

        return CREATE_BOARD_DRAWER_MOVE_OBJ(elem, {
            ...move,
            shapeType,
            shapeSquare,
            shapeConfig
        }, profileName, 'book');
    }

    getMoveVisualSettings(move, index, totalRanks, options = {}) {
        if(!move?.player?.[0] || !move?.player?.[1]) return null;

        const { arrowOpacity, primaryArrowColorHex, secondaryArrowColorHex, opponentArrowColorHex } = options;

        const isFuture = !!move.isFuture;
        const fillColor = index === 0 ? primaryArrowColorHex : secondaryArrowColorHex;
        // Future Moves arrows take their parent suggestion's rank, so they match its size.
        const scale = isFuture && !move.futureLine ? 1 : computeArrowScale(index, totalRanks);
        const arrowType = move.futureLine ? 'futureTinted' : isFuture ? 'future' : 'best';
        if(/^[a-zA-Z]@$/.test(move.player[0]))
            return getDropShape(move.player[0], move.player[1], fillColor, arrowOpacity);
        if(!move.player.every(square => /^[a-z]\d+$/.test(square))) return null;

        return {
            shapeType: 'arrow',
            shapeSquare: [move.player[0], move.player[1]],
            shapeConfig: moveArrowConfig(arrowType, fillColor, arrowOpacity, scale)
        };
    }

    getMoveShapes(mObj, idx, ctx) {
        const {
            totalRanks, arrowOpacity, primaryArrowColorHex, secondaryArrowColorHex,
            opponentArrowColorHex, hintDetail = 'full', moveAsFilledSquares,
            showFutureMoves, futureMovesOnHover, markedSquares, hintSquares
        } = ctx;

        const [from, to] = mObj.player, [oppFrom, oppTo] = mObj.opponent;
        const fillType = idx === 0 ? 1 : 0;
        const fillColor = fillType ? primaryArrowColorHex : secondaryArrowColorHex;
        const detail = mObj.hintDetail ?? hintDetail;
        const shapes = [];
        const visual = this.getMoveVisualSettings(mObj, idx, totalRanks, { arrowOpacity, primaryArrowColorHex, secondaryArrowColorHex, opponentArrowColorHex });

        if(!mObj.playerHidden && detail !== 'full') {
            const square = detail === 'destination' ? to : from;
            const alreadyMarked = hintSquares?.has(square);
            const playerShape = alreadyMarked ? null : getHintSquareShape(square, fillColor, arrowOpacity, detail === 'destination');
            if(playerShape) shapes.push(playerShape);
            hintSquares?.add(square);
        } else if(!mObj.playerHidden && /^[a-zA-Z]@$/.test(from)) {
            if(visual) shapes.push({ ...visual, bringToFront: idx === 0 && !mObj.isFuture });
        } else if(!mObj.playerHidden && moveAsFilledSquares) {
            const styleBase = `opacity:${arrowOpacity}; stroke-width:0.5%; stroke:black; rx:2; ry:2; fill:${fillColor};`;
            const fromStyle = styleBase + (markedSquares[fillType].includes(from) ? 'opacity:0;' : '');
            const toStyle = `filter:brightness(1.5); stroke-dasharray:4 4; ${styleBase}` + (markedSquares[fillType].includes(to) ? 'opacity:0;' : '');

            markedSquares[fillType].push(from, to);

            shapes.push(
                { shapeType: 'rectangle', shapeSquare: from, shapeConfig: { style: fromStyle } },
                { shapeType: 'rectangle', shapeSquare: to, shapeConfig: { style: toStyle } }
            );
        } else if(!mObj.playerHidden && visual) {
            shapes.push({ ...visual, bringToFront: idx === 0 && !mObj.isFuture });
        }

        if(!mObj.playerHidden && detail === 'full') {
            const shot = getAmazonsShot({ ...mObj, hintDetail: detail });
            shapes.push(...getShotShapes(shot, fillColor, arrowOpacity,
                mObj.isFuture && !mObj.futureLine ? 1 : computeArrowScale(idx, totalRanks), moveAsFilledSquares));
        }

        // The engine's expected reply is the first step of Future Moves.
        if(oppFrom && oppTo && !mObj.opponentHidden && showFutureMoves) {
            const opponentDetail = mObj.opponentHintDetail ?? 'full';
            // Hidden/destination-only own moves must not be disclosed by hover.
            const ownHover = mObj.playerHidden || detail === 'destination' ? oppFrom : from;
            const hoverSquare = /^[a-z]\d+$/.test(ownHover) ? ownHover
                : mObj.playerHidden || detail === 'piece'
                    ? (/^[a-z]\d+$/.test(oppFrom) ? oppFrom : oppTo) : to;
            const opponentStyle = getArrowStyle('futureTinted', opponentArrowColorHex, arrowOpacity);
            const opponentShapes = [];
            if(opponentDetail !== 'full') {
                const shape = getHintSquareShape(opponentDetail === 'piece' ? oppFrom : oppTo, opponentArrowColorHex, arrowOpacity, opponentDetail === 'destination');
                if(shape) opponentShapes.push(shape);
            } else if(/^[a-zA-Z]@$/.test(oppFrom)) {
                const shape = getDropShape(oppFrom, oppTo, opponentArrowColorHex, arrowOpacity);
                if(shape) opponentShapes.push(shape);
            } else if(moveAsFilledSquares) {
                [oppFrom, oppTo].forEach(square => {
                    const shape = getHintSquareShape(square, opponentArrowColorHex, arrowOpacity);
                    if(shape) opponentShapes.push(shape);
                });
            } else if(visual && /^[a-z]\d+$/.test(oppFrom) && /^[a-z]\d+$/.test(oppTo)) {
                const arrow = this.getMoveVisualSettings({ ...mObj, player: [oppFrom, oppTo] }, idx, totalRanks,
                    { arrowOpacity, primaryArrowColorHex, secondaryArrowColorHex });
                opponentShapes.push({ shapeType: 'arrow', shapeSquare: [oppFrom, oppTo],
                    shapeConfig: { ...arrow.shapeConfig, style: opponentStyle } });
            }
            if(opponentDetail === 'full') {
                opponentShapes.push(...getShotShapes(getAmazonsShot(mObj, true), opponentArrowColorHex,
                    arrowOpacity, computeArrowScale(idx, totalRanks), moveAsFilledSquares));
            }
            opponentShapes.forEach(shape => {
                if(futureMovesOnHover) shape.shapeConfig.style += ' display:none;';
                shapes.push({ ...shape, from: hoverSquare, isOpponent: true, forceHoverOnly: !!futureMovesOnHover });
            });
        }

        if(mObj.futureLine && futureMovesOnHover && mObj.parentMove?.from) {
            return shapes.map(shape => ({ ...shape, from: mObj.parentMove.from, forceHoverOnly: true,
                shapeConfig: { ...shape.shapeConfig, style: `${shape.shapeConfig?.style ?? ''} display:none;` } }));
        }

        return shapes;
    }

    buildMoveSiteEntries(move, shapes, profileName) {
        return shapes.map((shape) =>
            CREATE_BOARD_DRAWER_MOVE_OBJ(null, { ...move, ...shape }, profileName, 'move')
        );
    }

    async displayBookMoves(bookMoves, profile, funnelCurrent = null) {
        const profileNames = profile
            ? [profile]
            : [...new Set(bookMoves?.map(move => move?.profile).filter(Boolean) || [])];

        if(!profileNames.length || this.AcasInstance.screenTurnUnknown) return;

        for(const profileName of profileNames) {
            const variables = this.AcasInstance.pV[profileName];
            if(!variables) continue;
            const fen = this.AcasInstance.currentFen;
            const displayFen = this.AcasInstance.displayFen;
            const learning = this.AcasInstance.isLearningProfile(profileName);
            if(learning && (!this.AcasInstance.learningReviewFen
                || bookMoves.some(move => move.fen !== this.AcasInstance.displayFen))) continue;
            const positionFen = learning ? displayFen : fen;
            if(this.AcasInstance.domain === 'Screenshare'
                && bookMoves.some(move => move.profile === profileName && move.positionFen !== positionFen)) continue;
            const revision = (variables.bookHintRevision || 0) + 1;
            variables.bookHintRevision = revision;
            const hints = await getHintSettings(this.AcasInstance, profileName);
            const candidates = (bookMoves || []).filter(move => move?.profile === profileName);
            const movesForProfile = filterHintMoves(candidates, hints, fen).filter((move, index, moves) => {
                const mix = this.AcasInstance.suggestionMix;
                if(!learning && !funnelCurrent && mix?.filtersBooks(profileName) && move.hintDetail === 'full') return false;
                const squareKey = move.hintDetail === 'piece' ? 'from' : 'to';
                return move.hintDetail === 'full' || moves.findIndex(other => other[squareKey] === move[squareKey]) === index;
            });
            const { configKeys } = this.AcasInstance;

            const color = await this.AcasInstance.getConfigValue(
                configKeys.bookMoveColorHex,
                profileName
            );

            const opacity = (
                await this.AcasInstance.getConfigValue(
                    configKeys.bookMoveOpacity,
                    profileName
                )
            ) / 100;

            const displayMovesExternally = await this.AcasInstance.getConfigValue(
                configKeys.displayMovesOnExternalSite,
                profileName
            );

            const isCurrent = this.AcasInstance.pV[profileName] === variables && !this.AcasInstance.instanceClosed && !this.AcasInstance.screenTurnUnknown
                && this.AcasInstance.currentFen === fen && this.AcasInstance.displayFen === displayFen
                && this.AcasInstance.isLearningProfile(profileName) === learning && variables.bookHintRevision === revision
                && (!funnelCurrent || funnelCurrent());
            if(!isCurrent) continue;
            this.removeBookMarkings(profileName);

            const bookMoveShapes = movesForProfile
                .map((move, index) => {
                    if(!this.AcasInstance.learningMode || learning)
                        return this.buildBookMoveShape(move, index, movesForProfile, profileName, color, opacity, move.hintDetail);
                    const visual = this.getBookMoveVisualSettings(move, index, movesForProfile, color, opacity, move.hintDetail);
                    return visual ? CREATE_BOARD_DRAWER_MOVE_OBJ(null, { ...move, ...visual }, profileName, 'book') : null;
                })
                .filter(Boolean);

            this.AcasInstance.pV[profileName].bookMoveMarkings = bookMoveShapes.map(x => x.elem).filter(Boolean);

            if(displayMovesExternally || variables.bookHintsExternal) {
                const entries = displayMovesExternally ? FORMAT_MOVE_OBJ_TO_EXTERNAL_SITE(bookMoveShapes) : [];
                entries.forEach(entry => { entry.positionFen = positionFen; });
                this.AcasInstance.CommLink.commands.renderVisualsToSite(entries.length ? entries : [{ profileID: profileName, category: 'book', positionFen }]);
            }
            variables.bookHintsExternal = Boolean(displayMovesExternally);
        }
    }

    removeBookMarkings(profile) {
        const profileNames = profile
            ? [profile]
            : Object.keys(this.AcasInstance.pV || {});

        profileNames.forEach(profileName => {
            const profileMarks = this.AcasInstance.pV?.[profileName]?.bookMoveMarkings || [];

            profileMarks.forEach(mark => mark?.remove());

            if(this.AcasInstance.pV?.[profileName]) {
                this.AcasInstance.pV[profileName].bookMoveMarkings = [];
            }
        });
    }

    async markMoves(moveObjArr, profile, hints, isCurrent = () => true, silent = false) {
        const positionFen = this.AcasInstance.currentFen;
        const totalRanks = moveObjArr.filter(move => !move.isFuture).length;
        const BoardDrawer = this.AcasInstance.BoardDrawer;
        const cfgKeys = this.AcasInstance.configKeys;

        const [
            arrowOpacity,
            showFutureMoves,
            futureMovesOnHover,
            primaryArrowColorHex,
            secondaryArrowColorHex,
            opponentArrowColorHex,
            moveAsFilledSquares,
            displayMovesExternally,
            selectionEngine
        ] = await Promise.all([
            this.AcasInstance.getConfigValue(cfgKeys.arrowOpacity, profile).then(v => v/100),
            this.AcasInstance.getConfigValue(cfgKeys.showFutureMoves, profile),
            this.AcasInstance.getConfigValue(cfgKeys.futureMovesOnHover, profile),
            this.AcasInstance.getConfigValue(cfgKeys.primaryArrowColorHex, profile),
            this.AcasInstance.getConfigValue(cfgKeys.secondaryArrowColorHex, profile),
            this.AcasInstance.getConfigValue(cfgKeys.opponentArrowColorHex, profile),
            this.AcasInstance.getConfigValue(cfgKeys.moveAsFilledSquares, profile),
            this.AcasInstance.getConfigValue(cfgKeys.displayMovesOnExternalSite, profile)
                .then(value => value || window.ACAS_SCREENSHARE_ONLY && this.AcasInstance.domain === 'EloEye'),
            this.AcasInstance.getEngineName(profile)
        ]);

        const warningColors = {}, enabledWarnings = new Set();
        const warningSettings = await Promise.all([
            ...WARNING_TYPES.map(type => this.AcasInstance.getConfigValue(cfgKeys[`${type}ArrowColorHex`], profile)),
            ...WARNING_TYPES.map(type => this.AcasInstance.getConfigValue(cfgKeys[`mark${type[0].toUpperCase()}${type.slice(1)}Moves`], profile)),
            this.AcasInstance.getConfigValue(cfgKeys.onlyShowWarningMoves, profile)
        ]);
        WARNING_TYPES.forEach((type, i) => {
            warningColors[type] = warningSettings[i];
            if(warningSettings[i + WARNING_TYPES.length]) enabledWarnings.add(type);
        });
        const onlyShowWarningMoves = warningSettings[WARNING_TYPES.length * 2];

        hints ??= await getHintSettings(this.AcasInstance, profile);
        if(!isCurrent()) return;
        this.removeMarkings(profile, 'Make room for new move markings');

        const markedSquares = [[], []]; // [primary, secondary]

        const firstMove = moveObjArr.find(move => !move.isFuture);
        const bestMove = firstMove?.engineBest || firstMove;
        const hiddenMoves = new Set();
        // The engine searches every move in warning-only mode, but only the worst few are shown.
        const warningLimit = this.AcasInstance.pV[profile]?.suggestionAmount ?? Infinity;
        const warningOf = move => {
            const detected = !move.isFuture && !move.playerHidden && move !== bestMove ? getMoveWarning(bestMove, move) : null;
            return enabledWarnings.has(detected) ? detected : null;
        };
        // Mildest first: the most tempting bad moves matter more than obvious ones, and get the largest arrow.
        const keptWarnings = onlyShowWarningMoves
            ? moveObjArr.filter(warningOf).slice(0, Math.max(0, warningLimit)) : [];

        const shapeCtx = {
            totalRanks, arrowOpacity, primaryArrowColorHex, secondaryArrowColorHex,
            opponentArrowColorHex, hintDetail: hints.detail, moveAsFilledSquares,
            showFutureMoves, futureMovesOnHover, markedSquares, hintSquares: new Set()
        };

        const squareListeners = [];

        const hoverPosition = BoardDrawer.lastInputPosition;
        const hoveredSquare = hoverPosition?.[0] != null ? BoardDrawer.coordinateToFen?.(hoverPosition) : null;
        const revealOnHover = (square, elem) => {
            if(!elem) return;
            // Engine updates redraw while the cursor rests on the piece, so new shapes start revealed there.
            if(square === hoveredSquare) elem.style.display = 'inherit';

            const listener = BoardDrawer.addSquareListener(square, type => {
                elem.style.display = type === 'enter' ? 'inherit' : 'none';
            });

            squareListeners.push(listener);
        };

        const siteMoveShapes = [];
        const pipMoveShapes = [];
        const parentStyles = new Map();
        let visibleMoveIndex = 0;

        moveObjArr.forEach((mObj, idx) => {
            const shouldHideFuture = (hints.detail !== 'full' || moveAsFilledSquares) && mObj.isFuture;
            if(shouldHideFuture) return;
            if(mObj.isFuture && hiddenMoves.has(mObj.parentMove?.uci)) return;
            const parentStyle = mObj.futureLine ? parentStyles.get(mObj.parentMove?.uci) : null;
            if(mObj.futureLine && !parentStyle) return;

            const isCandidate = !mObj.isFuture && !mObj.playerHidden;
            const warning = warningOf(mObj);
            const warningRank = keptWarnings.indexOf(mObj);
            if(isCandidate && !mObj.suggestionMix && onlyShowWarningMoves && warningRank === -1) {
                hiddenMoves.add(mObj.playerUci);
                return;
            }

            // Threat-only candidates must not demote the first visible own move.
            // Warning-only mode keeps ranks so a warning move never takes the primary color.
            // Warning-only mode sizes arrows by badness instead of engine rank.
            const shapeIndex = onlyShowWarningMoves && warningRank !== -1 ? warningRank
                : mObj.playerHidden || onlyShowWarningMoves ? idx : visibleMoveIndex++;
            const moveIndex = mObj.suggestionMix ? 0 : shapeIndex;
            const moveCtx = mObj.suggestionMix ? {
                ...shapeCtx, totalRanks: 1, moveAsFilledSquares: false, showFutureMoves: false
            } : !warning ? shapeCtx : {
                ...shapeCtx,
                primaryArrowColorHex: warningColors[warning],
                secondaryArrowColorHex: warningColors[warning],
                ...(onlyShowWarningMoves ? { totalRanks: keptWarnings.length } : {})
            };
            if(isCandidate && !parentStyles.has(mObj.playerUci))
                parentStyles.set(mObj.playerUci, { index: moveIndex, ctx: moveCtx });
            const shapes = parentStyle ? this.getMoveShapes(mObj, parentStyle.index, parentStyle.ctx)
                : this.getMoveShapes(mObj, moveIndex, moveCtx);
            pipMoveShapes.push(...shapes);
            if(!shapes.length) return;

            const [from] = mObj.player;
            const elems = shapes
                .map(shape => !this.AcasInstance.learningMode || this.AcasInstance.isLearningProfile(profile)
                    ? BoardDrawer.createShape(shape.shapeType, shape.shapeSquare, shape.shapeConfig) : null)
                .map((elem, i) => {
                    if(!elem) return elem;
                    elem.dataset.profileId = profile;

                    const shape = shapes[i];
                    if(shape.forceHoverOnly) revealOnHover(shape.from ?? from, elem);

                    return elem;
                })
                .filter(Boolean);

            // Arrow mode's primary pick gets re-appended so it renders above
            // any others drawn before it.
            if(shapes[0].bringToFront && elems.length) {
                const parent = elems[0].parentElement;
                elems.forEach(elem => elem.localName === 'text' ? parent.appendChild(elem)
                    : parent.insertBefore(elem, parent.querySelector('text')));
            }

            this.AcasInstance.pV[profile].activeGuiMoveMarkings.push({ otherElems: elems });

            if(displayMovesExternally) {
                const entries = this.buildMoveSiteEntries(mObj, shapes, profile);
                const detectedWarning = isCandidate && mObj !== bestMove ? getMoveWarning(bestMove, mObj) : null;
                entries.forEach(entry => {
                    entry.data.positionFen = positionFen;
                    entry.data.selection = moveSelection(bestMove, mObj, idx, profile,
                        detectedWarning, isCandidate, selectionEngine);
                });
                // A presentation-only redraw must not trigger the site's Auto Move again.
                if(silent) entries.forEach(entry => { entry.data.suppressAutoMove = true; });
                siteMoveShapes.push(...entries);
            }
        });

        const variables = this.AcasInstance.pV[profile];
        if(displayMovesExternally || variables.hintsExternal) {
            const entries = FORMAT_MOVE_OBJ_TO_EXTERNAL_SITE(siteMoveShapes);
            this.AcasInstance.CommLink.commands.renderVisualsToSite(entries.length ? entries : [{ profileID: profile, category: 'move', isFuture: true, positionFen }]);
        }
        variables.hintsExternal = Boolean(displayMovesExternally);

        this.AcasInstance.pV[profile].activeSquareListeners = squareListeners;
        this.AcasInstance.pV[profile].pipMoveShapes = pipMoveShapes;
        // Future Moves matches each pick to the arrow actually drawn, warnings included.
        variables.moveStyles = new Map([...parentStyles].map(([uci, { index, ctx }]) => [uci, {
            color: index === 0 ? ctx.primaryArrowColorHex : ctx.secondaryArrowColorHex,
            rank: index, total: ctx.totalRanks
        }]));
        variables.pipWarningMoves = onlyShowWarningMoves
            ? moveObjArr.filter(move => move.suggestionMix || keptWarnings.includes(move)) : [];
        if(moveObjArr.some(move => move.suggestionMix)) {
            this.AcasInstance.suggestionMix?.markDelivered(profile, positionFen);
        }
    }

    removeMarkingFromProfile(p) {
        this.AcasInstance.pV[p].activeGuiMoveMarkings
            .forEach(markingObj => {
                markingObj.oppArrowElem?.remove();
                markingObj.playerArrowElem?.remove();
                markingObj?.otherElems?.forEach(x => x?.remove());
            });

        this.AcasInstance.pV[p].activeFutureMoveMarkings
            .forEach(markingObj => {
                markingObj.oppArrowElem?.remove();
                markingObj.playerArrowElem?.remove();
                markingObj?.otherElems?.forEach(x => x?.remove());
            });

        this.AcasInstance.pV[p].activeSquareListeners?.forEach(listener => listener?.remove?.());
        this.AcasInstance.pV[p].activeSquareListeners = [];
        this.AcasInstance.pV[p].activeGuiMoveMarkings = [];
        this.AcasInstance.pV[p].activeFutureMoveMarkings = [];
        this.AcasInstance.pV[p].pipMoveShapes = [];
    }

    removeMarkings(profile, reason) {
        if(this.AcasInstance.debugLogsEnabled) console.warn('[Remove markings] FOR:', reason);

        if(!profile) {
            Object.keys(this.AcasInstance.pV).forEach(profileName => {
                this.removeMarkingFromProfile(profileName);
            });
        } else {
            this.removeMarkingFromProfile(profile);
        }
    }

    async updateLearningBoard(specificProfile, learningModeOverride) {
        const instance = this.AcasInstance;
        const fen = instance.currentFen;
        const revision = this.learningViewRevision = (this.learningViewRevision || 0) + 1;
        const isCurrent = () => !instance.instanceClosed && instance.currentFen === fen && this.learningViewRevision === revision;
        const profiles = Object.entries(instance.pV);
        const previousModes = new Map(profiles.map(([profile, variables]) => [profile, variables.learningMode]));

        // Apply a manual toggle immediately, even if a board update supersedes
        // the asynchronous rendering work below.
        if(typeof learningModeOverride === 'boolean' && instance.pV[specificProfile]) {
            instance.pV[specificProfile].learningMode = learningModeOverride;
            updatePipFeedback(instance);
        }

        const [settings, ownColor] = await Promise.all([
            Promise.all(profiles.map(async ([profile, variables]) => ({ profile, variables,
                learningMode: profile === specificProfile && typeof learningModeOverride === 'boolean'
                    ? learningModeOverride : Boolean(await instance.getConfigValue(instance.configKeys.learningMode, profile)),
                learningPvAnimation: Boolean(await instance.getConfigValue(instance.configKeys.learningPvAnimation, profile)),
                learningPvAnimationStopOnEnemyMove: await instance.getConfigValue(instance.configKeys.learningPvAnimationStopOnEnemyMove, profile) !== false,
                feedbackInPip: Boolean(await instance.getConfigValue(instance.configKeys.feedbackInPip, profile)),
                playerColor: await instance.getPlayerColor(profile)
            }))), instance.getPlayerColor()
        ]);

        if(!isCurrent()) return;

        for(const setting of settings) {
            if(instance.pV[setting.profile] !== setting.variables) continue;
            setting.variables.learningMode = setting.learningMode;
            setting.variables.learningPvAnimation = setting.learningPvAnimation;
            setting.variables.learningPvAnimationStopOnEnemyMove = setting.learningPvAnimationStopOnEnemyMove;
            setting.variables.feedbackInPip = setting.feedbackInPip;
            setting.variables.feedbackPlayerColor = setting.playerColor;
        }

        const enabled = Object.values(instance.pV).some(variables => variables.learningMode);
        const wasEnabled = instance.learningMode;
        const previousReview = instance.learningReviewPostFen;
        const learningProfiles = settings.filter(setting => setting.learningMode);
        const reviewProfile = learningProfiles.find(setting => setting.profile === specificProfile)
            || learningProfiles.find(setting => setting.profile === instance.learningReviewProfile)
            || learningProfiles[0];
        const playerColor = reviewProfile?.playerColor || ownColor;

        instance.learningReviewProfile = reviewProfile?.profile;
        instance.learningMode = enabled;
        instance.instanceElem?.classList.toggle('learning-mode', enabled);
        syncFeedbackContainerState(instance);
        instance.instanceElem?.querySelectorAll('.instance-feedback').forEach(row => {
            row.classList.toggle('hidden', enabled && !instance.isLearningProfile(row.dataset.profileId));
        });

        const history = instance.gameStateHistory;
        const index = enabled ? history.findLastIndex((state, i) => i > 0
            && history[i - 1].fen?.full?.split(' ')[1] === playerColor
            && state.fen?.full?.split(' ')[1] !== playerColor
            && history[i - 1].fen.full.split(' ')[0] !== state.fen.full.split(' ')[0]) : -1;
        const reviewFen = index > 0 ? history[index - 1].fen.full : null;

        instance.learningReviewFen = reviewFen;
        instance.learningReviewPostFen = index > 0 ? history[index].fen.full : null;
        instance.displayFen = reviewFen || fen;
        const isLocalPlayLive = Boolean(instance.instanceElem?.classList?.contains('acas-local-play')) && !enabled && !wasEnabled;
        const targetPlacement = String(instance.displayFen || '').split(' ')[0];
        if(!isLocalPlayLive || instance.chessground?.getFen?.() !== targetPlacement) {
            instance.chessground?.set({ fen: instance.displayFen });
            instance.chessground?.redrawAll();
        }
        
        // Keep the last valid evaluation while the next review is being scored.
        // Resetting to equal here makes every played move flash through 0.00.
        if(enabled || wasEnabled !== enabled) {
            for(const [profile, variables] of Object.entries(instance.pV)) {
                if(!isCurrent()) return;
                if(specificProfile && profile !== specificProfile && wasEnabled === enabled
                    && previousReview === instance.learningReviewPostFen) continue;
                const learning = instance.isLearningProfile(profile);
                this.removeMarkings(profile, 'Learning view changed');
                this.removeBookMarkings(profile);
                variables.hintDisplayRevision = (variables.hintDisplayRevision || 0) + 1;
                if(previousModes.get(profile) !== learning || learning && previousReview !== instance.learningReviewPostFen) {
                    variables.currentSpeeches.forEach(speech => speech.cancel());
                    variables.currentSpeeches = [];
                }
                if(learning) for(const category of ['move', 'book', 'feedback']) {
                    instance.CommLink.commands.renderVisualsToSite([{
                        profileID: profile, category, isFuture: true, feedbackFen: fen,
                        feedbackRevision: instance.feedbackVisualRevision = Math.max(Date.now() * 1000, (instance.feedbackVisualRevision || 0) + 1)
                    }]);
                }
                if(learning && reviewFen) {
                    const analysis = history[index - 1].analysis?.[profile];
                    if(analysis?.engine === variables.analysisKey)
                        await instance.displayMoves(analysis.moves || [], profile, false, true, true);
                    if(!isCurrent()) return;
                    await instance.getAndDisplayBookMoves(reviewFen, profile);
                } else if(!learning) {
                    const cached = variables.hintCandidates;
                    if(cached?.fen === fen) await instance.displayMoves(cached.moves, profile, false, true);
                    if(!isCurrent()) return;
                    await instance.getAndDisplayBookMoves(fen, profile);
                }
            }
            if(enabled || wasEnabled) instance.renderMetric(instance.displayFen).catch(console.error);
        }
        if(!isCurrent()) return;
        updatePipFeedback(instance);
        if(enabled) await renderLearningFeedback.call(instance,
            previousReview === instance.learningReviewPostFen ? specificProfile : undefined);
        updatePipFeedback(instance);
    }

    getPgnConfig() {
        const instance = this.AcasInstance;
        const context = variantConfig({ chessVariant: instance.activeVariant });
        const profile = Object.values(instance.pV).find(variables =>
            variantConfig(variables).variant === context.variant);
        return { ...context, ...(profile?.variantText ? { variantText: profile.variantText } : {}),
            useChess960: context.useChess960 || Boolean(profile?.useChess960) };
    }

    async updatePgn() {
        const instance = this.AcasInstance;
        const element = instance.instanceElem?.querySelector('.instance-pgn');
        const opening = instance.instanceElem?.querySelector('.instance-opening-container span');
        if(!element || !opening || instance.instanceClosed) return;
        const request = this.pgnRequest = (this.pgnRequest || 0) + 1;
        const history = instance.gameStateHistory;
        const screenshare = instance.domain === 'Screenshare';
        const incomplete = history.some(state => state.historyIncomplete);
        if(incomplete && !screenshare) {
            element.innerText = 'PGN unavailable: moves were missed and the game history is incomplete.';
            opening.innerText = '';
            opening.title = '';
            updatePipOpening(instance);
            return;
        }
        const context = this.getPgnConfig();
        const variantTag = context.useChess960 || context.variant !== 'chess'
            ? `[Variant ${JSON.stringify(context.useChess960 && context.variant === 'chess' ? 'Chess960' : context.variant)}]\n` : '';
        if(instance.screenTurnUnknown) {
            element.innerText = `${variantTag}[SetUp "1"]\n[FEN "${instance.boardState.fen}"]\n[ACASTurn "unknown"]\n\n*`;
            opening.innerText = '';
            opening.title = '';
            updatePipOpening(instance);
            return;
        }
        const turnTag = screenshare && instance.CommLink?.turnAssumed ? '[ACASTurn "assumed"]\n' : '';
        if(context.variant === 'chess' && !context.useChess960) {
            const pgn = GET_PGN_FROM_STATE_HISTORY(history, { allowPartial: screenshare });
            const book = pgn && !incomplete ? FIND_OPENING_BY_PGN(pgn) : null;
            element.innerText = pgn === null ? 'PGN unavailable: the recorded moves could not be replayed.'
                : turnTag + (pgn || '1. (...)');
            opening.innerText = book ? `${book.name} (${book.eco})` : '';
            opening.title = opening.innerText;
            updatePipOpening(instance);
            return;
        }

        opening.innerText = '';
        opening.title = '';
        updatePipOpening(instance);
        if(element.classList.contains('hidden')) {
            element.innerText = 'Open PGN to generate variant move notation.';
            return;
        }

        const isCurrent = () => !instance.instanceClosed && this.pgnRequest === request
            && instance.gameStateHistory === history && !element.classList.contains('hidden')
            && instance.instanceElem?.querySelector('.instance-pgn') === element
            && JSON.stringify(this.getPgnConfig()) === JSON.stringify(context);
        element.innerText = 'Generating variant PGN...';
        try {
            this.pgnTransitions ??= new Map();
            const segment = screenshare && incomplete ? history.slice(history.findLastIndex(state => state.historyIncomplete)) : history;
            const result = await getVariantPgn(segment, { ...context, isCurrent }, this.pgnTransitions);
            if(isCurrent()) {
                const setup = screenshare && result?.pgn ? `${variantTag}[SetUp "1"]\n[FEN "${segment[0].fen.full}"]\n`
                    + turnTag + '\n' : '';
                element.innerText = setup + (result?.pgn || result?.error || 'PGN unavailable: the variant engine could not reconstruct this game.');
            }
        } catch(error) {
            if(isCurrent()) element.innerText = 'PGN unavailable: variant notation could not be generated.';
            console.warn('[PGN] Could not generate variant PGN:', error);
        }
    }

    async updateBoardFen(calculateMovesConfig) {
        const { history: boardStateHistory, playerColor } = this.AcasInstance.boardState;

        const currentStateObj = boardStateHistory.at(-1);
        const fen = currentStateObj?.fen?.full;
        const basicFen = currentStateObj?.fen?.basic;

        if(!fen) return;
        // Analysis and feedback only exist on the GUI side, so they're carried over by FEN.
        const mergeHistory = () => {
            const recorded = new Map(this.AcasInstance.gameStateHistory.map(state => [state.fen?.full, state]));
            return boardStateHistory.map(state => ({ ...state, analysis: recorded.get(state.fen?.full)?.analysis,
                feedback: recorded.get(state.fen?.full)?.feedback,
                feedbackLoss: recorded.get(state.fen?.full)?.feedbackLoss }));
        };
        const turnAssumed = this.AcasInstance.CommLink?.turnAssumed;
        const turnUnknown = this.AcasInstance.screenTurnUnknown;
        const same = basicFen && basicFen === this.lastAcceptedBasicFen && fen === this.AcasInstance.currentFen
            && this.boardUpdateFen === fen && this.lastTurnUnknown === turnUnknown;
        // A guessed side that gets confirmed leaves the FEN as it was, so the
        // running analysis still fits. Only the record and its turn tag change.
        if(same && this.lastTurnAssumed !== turnAssumed && !calculateMovesConfig?.skipValidityChecks) {
            this.lastTurnAssumed = turnAssumed;
            this.AcasInstance.gameStateHistory = mergeHistory();
            this.updatePgn().catch(error => console.warn('[PGN] Could not update game record:', error));
            return;
        }
        if(same && !calculateMovesConfig?.skipValidityChecks) return;
        if(same && calculateMovesConfig?.specificProfileName) {
            await this.AcasInstance.calculateBestMoves(fen, calculateMovesConfig);
            return;
        }

        if(this.assistanceFen !== fen) {
            this.assistanceFen = fen;
            this.assistancePositionStartedAt = Date.now();
        }
        const request = (this.boardUpdateRequest || 0) + 1;
        this.boardUpdateRequest = request;
        this.boardUpdateFen = fen;
        this.lastTurnUnknown = turnUnknown;
        this.lastTurnAssumed = turnAssumed;
        const previousFen = this.AcasInstance.currentFen;
        const dimensions = GET_BOARD_DIMENSIONS_FROM_FEN(fen);
        if(this.AcasInstance.boardDimensions.width !== dimensions[0]
            || this.AcasInstance.boardDimensions.height !== dimensions[1]) {
            await this.AcasInstance.setupEnvironment(this.AcasInstance.variantStartPosFen || fen, dimensions);
            if(this.boardUpdateRequest !== request || this.AcasInstance.instanceClosed) return;
        }

        // Both histories are [initial, ..., newest]. The whole history is replaced so that
        // reloading the GUI doesn't clear it.
        this.AcasInstance.gameStateHistory = mergeHistory();

        const instanceElem = this?.AcasInstance?.instanceElem;
        const instanceFenElem = instanceElem?.querySelector('.instance-fen');

        this.AcasInstance.engineStopCalculating(false, 'New board FEN, any running calculations are now useless!');
        this.removeMarkings(null, 'New board FEN');
        this.removeBookMarkings();
        resetPipHints(this.AcasInstance);

        if(fen) {
            if(this.AcasInstance.currentFen !== fen) {
                Object.values(this.AcasInstance.pV).forEach(variables => {
                    delete variables.spokenSuggestions;
                });
            }
            this.AcasInstance.currentFen = fen;
            recordUniquePosition(fen);
            if(typeof document !== 'undefined') document.dispatchEvent(new CustomEvent('acas-board-position', {
                detail: { instance: this.AcasInstance }
            }));
            // Cancel stale calculations and board markings immediately.
            // Keep the latest feedback text visible while the next rating is calculated.
            prepareFeedbackPosition.call(this.AcasInstance, fen);
            setDynamicSettingsContext(this.AcasInstance.instanceID, fen, {
                ...currentStateObj,
                opponentMoveTime: currentStateObj.opponentMoveTime ?? null,
                playerColor: playerColor || 'w'
            });
            await this.AcasInstance.syncDynamicSettings();
            if(this.boardUpdateRequest !== request || this.AcasInstance.currentFen !== fen || this.AcasInstance.instanceClosed) return;
            await START_CONCEAL_ASSISTANCE_POSITION(this.AcasInstance, fen, this.assistancePositionStartedAt);
            if(this.boardUpdateRequest !== request || this.AcasInstance.currentFen !== fen || this.AcasInstance.instanceClosed) return;
            if(instanceFenElem) instanceFenElem.innerText = fen;

            await this.updateLearningBoard();
            if(this.boardUpdateRequest !== request || this.AcasInstance.currentFen !== fen) return;
        }

        // Variant reconstruction must not delay the next live engine calculation.
        this.updatePgn().catch(error => console.warn('[PGN] Could not update game record:', error));

        // For each profile config
        Object.keys(this.AcasInstance.pV).forEach(profileName => {
            this.AcasInstance.pV[profileName].hintCandidates = null;
            this.AcasInstance.pV[profileName].pendingMoveDisplay = null;
            if(!this.AcasInstance.isLearningProfile(profileName)) {
                this.AcasInstance.pV[profileName].currentSpeeches.forEach(synthesis => synthesis.cancel());
                this.AcasInstance.pV[profileName].currentSpeeches = [];
            }

            this.AcasInstance.pV[profileName].futureMoves = [];

            if(!this.AcasInstance.isLearningProfile(profileName)) {
                this.AcasInstance.getAndDisplayBookMoves(fen, profileName);
            }
        });
        if(!this.AcasInstance.learningMode) {
            this.AcasInstance.renderMetric(this.AcasInstance.displayFen).catch(console.error);
        }

        if(basicFen) this.lastAcceptedBasicFen = basicFen;
        annotateOpponentMove.call(this.AcasInstance, currentStateObj, previousFen).catch(error => console.warn('[Audio] Move annotation failed:', error));
        this.AcasInstance.renderFeedback(currentStateObj).catch(error => console.warn('[Feedback] Board refresh failed:', error));
        // A newly accepted position belongs to every profile, including engines that became ready together.
        this.AcasInstance.calculateBestMoves(fen, { ...calculateMovesConfig, specificProfileName: undefined }).catch(error =>
            console.error('[Engine] Board update calculation failed:', error));

        if(this.AcasInstance.debugLogsEnabled) {
            const fens = [this.AcasInstance.currentFen, fen];
            const fensString = fens.map(x => x.split(' ')[0]).join(',');
            const boardUrl = new URL('../../../../board/', import.meta.url);
            boardUrl.searchParams.set('fens', fensString);
            boardUrl.searchParams.set('o', this.AcasInstance.lastOrientation);

            console.warn(
                '%c[ NEW FEN RECEIVED! ]', 'color: neon; font-weight: bold; font-size: 50px;'
            );
            console.warn(
                '[Logical Change Detection] New board FEN received:', boardUrl.href,
                { fen, currentStateObj }
            );
        }
    }

    updateBoardOrientation(orientation) {
        if(orientation === this.AcasInstance.lastOrientation) return;

        this.AcasInstance.lastOrientation = orientation;

        Object.keys(this.AcasInstance.pV).forEach(profileName => {
            this.AcasInstance.pV[profileName].lastCalculatedFen = null;
        });

        const orientationWord = orientation === 'b' ? 'black' : 'white';

        const evalBarElem = this.AcasInstance.instanceElem.querySelector('.eval-bar');

        if(orientation === 'b')
            evalBarElem.classList.add('reversed');
        else
            evalBarElem.classList.remove('reversed');

        this.AcasInstance.chessground.toggleOrientation();
        this.AcasInstance.chessground.redrawAll();
        this.AcasInstance.chessground.set({ 'orientation': orientationWord });

        this.AcasInstance.BoardDrawer.setOrientation(orientation);
        if(this.AcasInstance.currentFen) {
            this.AcasInstance.renderMetric(this.AcasInstance.learningMode ? this.AcasInstance.displayFen : this.AcasInstance.currentFen).catch(console.error);
        }
        updatePipEvaluation(this.AcasInstance);
        if(typeof document !== 'undefined') document.dispatchEvent(new CustomEvent('acas-board-position', {
            detail: { instance: this.AcasInstance }
        }));
    }

    updateMoveProgress(text, status, profile) {
        if(!this.AcasInstance.instanceElem) return;

        const infoTextElem = this.AcasInstance.instanceElem.querySelector('.instance-info-text');

        infoTextElem.innerText = text;

        updatePipData({ moveProgressText: text, isWinning: status }, this.AcasInstance, profile);

        const statusArr = ['info-text-winning', 'info-text-losing'];

        if(typeof status === 'number' && status !== 0) {
            infoTextElem.classList.add(statusArr[status === 1 ? 0 : 1]);
            infoTextElem.classList.remove(statusArr[status === 1 ? 1 : 0]);
        } else {
            infoTextElem.classList.remove(statusArr[0]);
            infoTextElem.classList.remove(statusArr[1]);
        }

        infoTextElem.classList.remove('hidden');
    }

    resetEval() {
        this.evalUpdateRevision = (this.evalUpdateRevision || 0) + 1;
        this.evaluationData = null;
        this.liveEvaluationProfile = null;
        Object.values(this.AcasInstance.pV).forEach(variables => {
            variables.pipEvalRevision = (variables.pipEvalRevision || 0) + 1;
            delete variables.pipEvaluationData;
        });
        const evalFill = this.AcasInstance.instanceElem?.querySelector('.eval-fill');
        if(evalFill) {
            evalFill.style.height = '50%';
            evalFill.parentElement.title = '';
        }
        updatePipEvaluation(this.AcasInstance);
    }

    async updateEval(centipawnEval, mate, profile, analyzedColor, review = false, context = {}) {
        const instance = this.AcasInstance;
        const variables = instance.pV[profile];
        const instanceElem = instance.instanceElem;
        const fen = context.fen ?? (review ? instance.learningReviewFen : instance.currentFen);
        const postFen = context.postFen ?? instance.learningReviewPostFen;
        const isCurrent = () => !instance.instanceClosed && instance.instanceElem === instanceElem
            && instance.pV[profile] === variables
            && (review ? instance.isLearningProfile(profile)
                && instance.learningReviewFen === fen
                && instance.learningReviewPostFen === postFen
                : !instance.isLearningProfile(profile) && instance.currentFen === fen)
            && (!context.isCurrent || context.isCurrent());
        if(!instanceElem || !variables || !fen || !isCurrent()) return;
        if(!review && analyzedColor !== fen.split(' ')[1]) return;
        const revision = variables.pipEvalRevision = (variables.pipEvalRevision || 0) + 1;
        // Follow the profile's selected side, including reverseSide. Visual
        // orientation stays independent; the bar still stores White's advantage.
        const playerColor = await instance.getPlayerColor(profile);
        if(revision !== variables.pipEvalRevision || !isCurrent()) return;
        // Leave the bar alone on the unselected side's turn.
        if(!review && fen.split(' ')[1] !== playerColor) return;
        const evaluation = evaluationForPlayer(centipawnEval, mate, analyzedColor, playerColor);
        const evalFill = instanceElem.querySelector('.eval-fill');
        if(!evalFill || !evaluation) return;
        const previous = variables.pipEvaluationData;
        const depth = Number(context.depth) || 0;
        if(previous?.fen === fen && previous.review === review && previous.variables === variables
            && previous.playerColor === playerColor
            && (!review || previous.postFen === postFen) && previous.depth > depth) return;

        variables.pipEvaluationData = {
            eval: evaluation.whiteAdvantage, playerColor, centipawnEval: evaluation.whiteEvaluation,
            text: lineEvaluation(mate ? null : centipawnEval, mate ? centipawnEval : null, analyzedColor, 0, 2)?.text ?? '',
            mate: mate ? Number(centipawnEval) * (analyzedColor === 'w' ? 1 : -1) : null,
            fen, postFen, profile, variables, review, depth
        };
        updatePipEvaluation(instance);

        // Every PiP profile keeps its score, while one profile owns the GUI bar.
        if(review ? instance.learningReviewProfile !== profile : instance.learningMode) return;
        if(!review && this.liveEvaluationProfile && instance.pV[this.liveEvaluationProfile]
            && this.liveEvaluationProfile !== profile) return;
        if(!review) this.liveEvaluationProfile = profile;
        this.evaluationData = variables.pipEvaluationData;
        // An open future line owns the bar until it closes, then shows this score.
        if(instance.futureLine?.board) return;
        evalFill.style.height = `${evaluation.whiteAdvantage * 100}%`;
        evalFill.parentElement.title = this.evaluationData.text;
    }

    displayConnectionIssueWarning() {
        const connectionWarningElem = this.AcasInstance.instanceElem?.querySelector('.connection-warning');

        if(connectionWarningElem) {
            connectionWarningElem.classList.remove('hidden');
        }
    }

    clearOpeningText() {
        const instanceElem = this?.AcasInstance?.instanceElem;
        const instanceOpeningElem = instanceElem?.querySelector('.instance-opening-container span');

        if(instanceOpeningElem) {
            instanceOpeningElem.innerText = '';
            instanceOpeningElem.title = '';
        }
        updatePipOpening(this.AcasInstance);
    }

    removeConnectionIssueWarning() {
        const connectionWarningElem = this.AcasInstance.instanceElem?.querySelector('.connection-warning');

        if(connectionWarningElem) {
            connectionWarningElem.classList.add('hidden');
        }
    }

    frontLog(str) {
        const message = `[FRONTEND] ${str}`;
        logActivity('site', str, { instanceID: this.AcasInstance.instanceID });

        console.log('%c' + message, 'color: dodgerblue');
    }
}