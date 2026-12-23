import { setProfileBubbleStatus } from '../gui/profiles.js';
import { fillDynamicEngineOptionContainer, setDynamicOptionsReady } from '../gui/dynamicEngineOptions.js';
import { updatePipData, updatePipHints } from '../gui/pip.js';
import { setDynamicSettingsContext } from '../gui/dynamicSettings.js';
import { isActivityLoggingEnabled, logActivity } from '../misc/activityLog.js';
import { evaluationForPlayer } from '../misc/evaluation.js';
import { annotateEvaluation } from './annotate.js';
import { parseVariantMove } from '../misc/variantPosition.js';
import { replayPv, replayPvAsync } from '../misc/moveNotation.js';
import { isBuiltInFairyEngine } from './fairyVariant.js';
import { recordEngineAnalysis } from './renderFeedback.js';
import { isLc0Engine, isUpstreamLc0 } from './lc0Engines.js';

export default async function engineMessageProcessor(msg, profile) {
    msg = msg?.trim();

    if(!msg) return;

    const profileObj = this.pV[profile];

    if(isActivityLoggingEnabled()) {
        logActivity(/^(?:info string )?(?:error|failed|failure)\b|\bno such option\b/i.test(msg) ? 'error' : 'engine-output', msg, {
            instanceID: this.instanceID,
            profile,
            ...this.getEngineActivityContext(profile)
        });
    }

    if(!profileObj) {
        if(this.debugLogsEnabled) console.warn('Attempted to process an engine message from a nonexisting engine, uhh, ghosts?');

        return;
    }

    const isFusionEngine = !profileObj.useExternalChessEngine && profileObj.requestedEngine === 'acas-fusion';
    const data = PARSE_UCI_RESPONSE(msg);
    const isBestmove = Object.hasOwn(data, 'bestmove');
    const oldestUnfinishedCalcRequestObj = this.pV[profile].pendingCalculations.find(x => !x.finished);

    if(oldestUnfinishedCalcRequestObj && !profileObj.useExternalChessEngine
        && profileObj.requestedEngine === 'rodent-v'
        && /^info string search limited to [1-9]\d* nodes$/.test(msg)) {
        oldestUnfinishedCalcRequestObj.rodentNodeLimited = true;
    }

    // A missing mandatory human policy is not checkmate/stalemate. Wait for the
    // following bestmove to finish the request, preserving search queue order.
    if(isFusionEngine && msg.startsWith('info string Fusion: error: ')) {
        if(oldestUnfinishedCalcRequestObj) {
            oldestUnfinishedCalcRequestObj.fusionFailure = msg.slice('info string Fusion: error: '.length);
        }
        return;
    }

    if(oldestUnfinishedCalcRequestObj) {
        oldestUnfinishedCalcRequestObj.rawLine = msg;

        if(!data.pv && !isBestmove) recordEngineAnalysis.call(this, data, oldestUnfinishedCalcRequestObj, profile);
    }

    if(!isBestmove && !data.pv && msg.startsWith('info ') && oldestUnfinishedCalcRequestObj) oldestUnfinishedCalcRequestObj.lastData = data;

    const isMessageForCurrentFen = Boolean(oldestUnfinishedCalcRequestObj?.fen)
        && oldestUnfinishedCalcRequestObj.fen === this.currentFen && !this.screenTurnUnknown;

    // Keep notation tied to the search root, including turn overrides. The PIP
    // can show another instance/profile than the currently selected settings.
    const movePosition = {
        fen: oldestUnfinishedCalcRequestObj?.analyzedFen ?? oldestUnfinishedCalcRequestObj?.fen,
        chessVariant: oldestUnfinishedCalcRequestObj?.chessVariant ?? profileObj.chessVariant ?? this.activeVariant,
        useChess960: oldestUnfinishedCalcRequestObj?.useChess960 ?? profileObj.useChess960,
        variantText: oldestUnfinishedCalcRequestObj?.variantText ?? profileObj.variantText
    };
    const calculationTimeElapsed = oldestUnfinishedCalcRequestObj?.startedAt
        ? Date.now() - oldestUnfinishedCalcRequestObj.startedAt
        : 0;

    if(isMessageForCurrentFen && (msg.startsWith('info ') || isBestmove)) {
        updatePipData({
            calculationTimeElapsed,
            calculationFinished: isBestmove,
            ...(data.nodes != null ? { nodes: data.nodes } : {})
        }, this, profile);
    }

    let parsedMove, pvMoves, illegalRoot = false;

    if((data.pv || isBestmove) && (!oldestUnfinishedCalcRequestObj?.legalRootMoves || isMessageForCurrentFen)) {
        const line = data.pv?.trim().split(/\s+/) || [data.bestmove];
        const playerMove = parseVariantMove(line[0]);

        if(isMessageForCurrentFen && oldestUnfinishedCalcRequestObj.legalRootMoves) {
            const terminal = isBestmove && ['', '0000', '0', '(none)', 'none'].includes(String(data.bestmove ?? '').trim());
            illegalRoot = !terminal && !oldestUnfinishedCalcRequestObj.legalRootMoves.has(playerMove?.uci);
            if(illegalRoot && !isBestmove) return;
            if(data.pv) {
                let prefix;
                if((movePosition.chessVariant || 'chess') === 'chess' && !movePosition.useChess960) {
                    if(line.length > 1) prefix = replayPv(line, { ...movePosition, pvLimit: 101 });
                } else {
                    const calc = oldestUnfinishedCalcRequestObj, rank = Number(data.multipv) || 1;
                    calc.pvRequests ??= new Map();
                    calc.pvRequests.set(rank, data);
                    const current = () => !this.instanceClosed && this.pV[profile] === profileObj && this.currentFen === calc.fen
                        && !calc.finished && !calc.stopRequested && calc.pvRequests.get(rank) === data;
                    if(line.length > 1) prefix = await replayPvAsync(line, { ...movePosition, pvLimit: 101 }, null, current);
                    if(!current()) return;
                }
                // Root legality was checked independently. A bad continuation
                // must not take away the valid primary suggestion.
                if(prefix) {
                    data.pv = line.slice(0, Math.max(1, prefix.length)).join(' ');
                    line.length = Math.max(1, prefix.length);
                }
            }
        }
        pvMoves = line.map(parseVariantMove);
        if(playerMove && !illegalRoot) {
            if(data.pv && oldestUnfinishedCalcRequestObj) oldestUnfinishedCalcRequestObj.lastData = data;
            parsedMove = CREATE_MOVE_OBJ({
                playerMove,
                opponentMove: pvMoves[1],
                cp: data.cp ?? (isFusionEngine ? null : undefined),
                mate: data.mate,
                profile,
                ranking: Number(data.multipv) || 1
            });

            Object.assign(parsedMove, movePosition, { playerUci: playerMove.uci });
            if(data.pv) parsedMove.pv = line.slice(0, 101);
            if(oldestUnfinishedCalcRequestObj?.legalRootMoves) parsedMove.positionFen = oldestUnfinishedCalcRequestObj.fen;
            // Policy engines such as Maia 3 report move probability as a percentage.
            if(typeof data.prob === 'number' && data.prob >= 0 && data.prob <= 100) parsedMove.policy = data.prob / 100;
            recordEngineAnalysis.call(this, data, oldestUnfinishedCalcRequestObj, profile, parsedMove);

            // Streaming redraws consume pastMoveObjects; retain each final rank for EloEye's completion barrier.
            if(data.pv && isMessageForCurrentFen) {
                oldestUnfinishedCalcRequestObj.eloeyeMoves ??= new Map();
                oldestUnfinishedCalcRequestObj.eloeyeMoves.set(parsedMove.ranking, parsedMove);
            }

            if(data.pv && isFusionEngine && oldestUnfinishedCalcRequestObj) {
                // Fusion publishes a complete ranked set starting at MultiPV 1.
                // Keep that set separate from earlier mixed/fallback iterations.
                if(parsedMove.ranking === 1) {
                    oldestUnfinishedCalcRequestObj.fusionMoves = [];
                    oldestUnfinishedCalcRequestObj.fusionPrimaryData = data;
                    if(isMessageForCurrentFen) profileObj.futureMoves = [];
                }
                oldestUnfinishedCalcRequestObj.fusionMoves ??= [];
                oldestUnfinishedCalcRequestObj.fusionMoves.push(parsedMove);
            } else if(data.pv && isMessageForCurrentFen) {
                profileObj.pastMoveObjects.push(parsedMove);
            }
        } else if(!illegalRoot) {
            recordEngineAnalysis.call(this, data, oldestUnfinishedCalcRequestObj, profile);
        }
    }

    const isMsgNoSuchOption = msg.includes('No such option') && !msg.includes('Variant') && !msg.includes('UCI_');
    // Fusion recovery diagnostics can quote "Failed" from a retryable error.
    // Only its explicit final failure plus bestmove completes that search.
    const isMsgFailure = msg.includes('Failed') && !msg.includes('MIME type')
        && !msg.startsWith('info string Fusion:');
    const isMsgOption = /^option\s+name\s/i.test(msg);

    if(isMsgOption) {
        if(!profileObj.useExternalChessEngine && isUpstreamLc0(profileObj.requestedEngine)
            && /^option\s+name\s+(?:WeightsFile|Backend)\s+type\s/i.test(msg)) return;
        if(/^option\s+name\s+UCI_Variant\s+type\s+combo\b/i.test(msg)) {
            const chessVariants = PARSE_UCI_OPTION(msg)?.vars ?? [];

            profileObj.chessVariants = chessVariants;
            this.guiBroadcastChannel.postMessage({ type: 'updateChessVariants', data: chessVariants });
        }

        // Register in wire order, but never block normal bestmove processing behind
        // startup: settings applied on bestmove may themselves request another uciok.
        profileObj.uciOptionRegistrations ??= Promise.resolve();
        profileObj.uciOptionRegistrations = profileObj.uciOptionRegistrations.then(() => {
            if(this.pV[profile] !== profileObj || this.instanceClosed) return;

            return fillDynamicEngineOptionContainer(msg, profile, this.instanceID,
                profileObj.useExternalChessEngine ? profileObj.externalChessEngine : this.getEngineAcasObj(profile)?.type,
                profileObj.useExternalChessEngine);
        }).catch(console.error);

        await profileObj.uciOptionRegistrations;

        return;
    }

    const finishOldestUnfinishedCalculation = () => {
        // Unsolicited/late bestmove must not finish a different profile's work.
        if(!oldestUnfinishedCalcRequestObj || oldestUnfinishedCalcRequestObj.finished) return;

        if(isBestmove) profileObj.externalSearchRecoveryAttempts = 0;

        oldestUnfinishedCalcRequestObj.finished = true;
        clearTimeout(profileObj.currentMovetimeTimeout);
        clearTimeout(profileObj.currentStopTimeout);

        const request = profileObj.pendingCalculationRequest;

        delete profileObj.pendingCalculationRequest;

        // Compare the full FEN: the same pieces can have a different side to move.
        if(!profileObj.recoveringSearch && (request || oldestUnfinishedCalcRequestObj.fen !== this.currentFen)) {
            this.calculateBestMoves(this.currentFen, request?.fen === this.currentFen
                ? request.config : { specificProfileName: profile }).catch(console.error);
        }
    }

    if(isMsgNoSuchOption) {
        const p = await GET_PROFILE_FOR_INSTANCE(profile, this.instanceID);
        const profileChessEngine = p.config.chessEngine;
        const missingOptionName =  msg.split('No such option:')?.[1]?.trim();

        toast.warning(`"${missingOptionName}" not supported on ${profileChessEngine} (Running on profile "${GET_HUMAN_READABLE_PROFILE_NAME(profile)}")`, 4000);

        return;
    }

    if(isMsgFailure) {
        finishOldestUnfinishedCalculation();

        const p = await GET_PROFILE_FOR_INSTANCE(profile, this.instanceID);
        const profileChessEngine = p.config.chessEngine;

        toast.warning(`"${msg}" ("${profileChessEngine}" running on profile "${GET_HUMAN_READABLE_PROFILE_NAME(profile)}")`, 4e4);

        return;
    }

    if(!data?.currmovenumber && this.logEngineMessages) console.warn(`${profile} ->`, msg, `\n(Message is for FEN -> ${oldestUnfinishedCalcRequestObj?.fen})`);

    if(msg.includes('info') && isMessageForCurrentFen) {
        if(data?.multipv == null || data.multipv === 1) {
            if(data?.depth) {
                const depthText = TRANS_OBJ?.calculationDepth ?? 'Depth';
                const winningText = TRANS_OBJ?.winning ?? 'Winning';
                const losingText = TRANS_OBJ?.losing ?? 'Losing';

                const progressMate = Number.isFinite(data.rootmate) ? data.rootmate
                    : Number.isFinite(data.rootcp) ? null : data.mate;
                if(progressMate && !this.isLearningProfile(profile)) {
                    const isWinning = progressMate > 0;
                    const mateText = `${isWinning ? winningText : losingText} ${Math.abs(progressMate)}`;

                    this.Interface.updateMoveProgress(`${mateText} | ${depthText} ${data.depth}`, isWinning ? 1 : 2, profile);
                } else {
                    this.Interface.updateMoveProgress(`${depthText} ${data.depth}`, 0, profile);
                }

                updatePipData({ depth: data.depth }, this, profile);
            }

            if((data?.cp != null || data?.mate != null || Number.isFinite(data.rootcp)
                || Number.isFinite(data.rootmate)) && isMessageForCurrentFen) {
                const fen = this.currentFen;
                const hasRootScore = Number.isFinite(data.rootcp);
                const hasRootMate = Number.isFinite(data.rootmate);
                const mate = hasRootMate || (!hasRootScore && data.mate != null);
                const score = hasRootMate ? data.rootmate : hasRootScore ? data.rootcp : mate ? data.mate : data.cp;

                // Capture synchronously: a fast worker can deliver bestmove while color lookup is pending.
                const primaryScore = { score, mate };

                oldestUnfinishedCalcRequestObj.primaryScore = primaryScore;

                if(!/\b(?:lowerbound|upperbound)\b/.test(msg) && oldestUnfinishedCalcRequestObj.annotationEligible) {
                    oldestUnfinishedCalcRequestObj.annotationScore = primaryScore;
                }

                const analyzedColor = oldestUnfinishedCalcRequestObj?.analyzedColor
                    ?? oldestUnfinishedCalcRequestObj?.fen?.split(' ')[1];
                const evaluation = evaluationForPlayer(score, mate, analyzedColor, await this.getPlayerColor());

                if(this.pV[profile] !== profileObj || this.currentFen !== fen
                    || oldestUnfinishedCalcRequestObj.primaryScore !== primaryScore) return;

                if(evaluation && oldestUnfinishedCalcRequestObj) {
                    oldestUnfinishedCalcRequestObj.primaryEvaluation = evaluation.playerEvaluation;
                    // Hypothetical turns, restricted searches and score bounds
                    // are useful for hints, but must not move the position's bar.
                    if(oldestUnfinishedCalcRequestObj.annotationEligible && !/\b(?:lowerbound|upperbound)\b/.test(msg)) {
                        await this.Interface.updateEval(score, mate, profile, analyzedColor, false, {
                            fen, depth: Number(data.depth) || 0,
                            isCurrent: () => oldestUnfinishedCalcRequestObj.primaryScore === primaryScore
                                && !oldestUnfinishedCalcRequestObj.stopRequested
                        });
                    }
                }
            }
        }
    }

    if((data?.rootwdl || data?.wdl) && isMessageForCurrentFen && !this.isLearningProfile(profile)
        && (data.multipv == null || data.multipv === 1)) {
        const [winChance, drawChance, lossChance] = data.rootwdl || data.wdl;

        updatePipData({ winChance, drawChance, lossChance }, this, profile);
    }

    if(data?.pv && isMessageForCurrentFen) {
        const fusionMoves = oldestUnfinishedCalcRequestObj?.fusionMoves;
        let moves = pvMoves;

        if(!moves[0]) return;

        if(moves?.length === 1) // if no opponent move guesses yet
            moves = [...moves, null];

        const isMovetimeLimited = Boolean(oldestUnfinishedCalcRequestObj?.engineMovetime)
            || Boolean(await this.getConfigValue(this.configKeys.maxMovetime, profile));
        const onlyShowTopMoves = await this.getConfigValue(this.configKeys.onlyShowTopMoves, profile);
        const movesOnDemand = await this.getConfigValue(this.configKeys.movesOnDemand, profile);
        const moveDisplayDelay = await this.getConfigValue(this.configKeys.moveDisplayDelay, profile);

        if(this.pV[profile] !== profileObj || this.instanceClosed
            || this.currentFen !== oldestUnfinishedCalcRequestObj.fen || oldestUnfinishedCalcRequestObj.finished) return;
        if(oldestUnfinishedCalcRequestObj.legalRootMoves
            && oldestUnfinishedCalcRequestObj.eloeyeMoves.get(parsedMove.ranking) !== parsedMove) return;
        // A newer Fusion set can arrive while settings are being read. Do not
        // restore an obsolete continuation or suggestion after that replacement.
        if(isFusionEngine && (this.pV[profile] !== profileObj || this.currentFen !== oldestUnfinishedCalcRequestObj.fen
            || fusionMoves !== oldestUnfinishedCalcRequestObj.fusionMoves || !fusionMoves?.includes(parsedMove))) return;

        const markingLimit = this.pV[profile].multiPV;
        const isDelayActive = moveDisplayDelay && moveDisplayDelay > 0;

        const reportedMoves = isFusionEngine
            ? fusionMoves.slice(0, markingLimit)
            : [...oldestUnfinishedCalcRequestObj.eloeyeMoves.values()]
                .sort((a, b) => a.ranking - b.ranking).slice(0, markingLimit);
        const [topMoveObjects] = GET_UNIQUE_MOVES(reportedMoves);
        const ownFutureMove = moves?.[2];

        if(oldestUnfinishedCalcRequestObj.legalRootMoves)
            profileObj.futureMoves = profileObj.futureMoves.filter(move => move.parentMove?.uci !== moves[0].uci);
        if(ownFutureMove) {
            const futureMoveObj = CREATE_MOVE_OBJ({
                playerMove: ownFutureMove,
                profile,
                cp: isFusionEngine ? null : 0,
                ranking: 99
            });

            Object.assign(futureMoveObj, movePosition);
            futureMoveObj.isFuture = true;
            futureMoveObj.parentMove = moves?.[0];
            if(parsedMove.positionFen) {
                futureMoveObj.positionFen = parsedMove.positionFen;
                futureMoveObj.afterReply = parsedMove.opponentUci;
            }

            const futureMoves = this.pV[profile].futureMoves;

            // Ensure the best future is selected
            const existingIndex = futureMoves.findIndex(move =>
                move.parentMove?.from === futureMoveObj.parentMove?.from &&
                move.parentMove?.to === futureMoveObj.parentMove?.to &&
                move.parentMove?.promotion === futureMoveObj.parentMove?.promotion &&
                move.parentMove?.uci === futureMoveObj.parentMove?.uci
            );

            if(existingIndex !== -1) {
                futureMoves.splice(existingIndex, 1);
            }

            futureMoves.push(futureMoveObj);
        }

        updatePipData({ calculationTimeElapsed, 'nodes': data?.nodes, topMoveObjects }, this, profile);
        
        const isSearchInfinite = oldestUnfinishedCalcRequestObj.isSearchInfinite;

        if(this.pV[profile] !== profileObj || this.instanceClosed
            || this.currentFen !== oldestUnfinishedCalcRequestObj.fen || oldestUnfinishedCalcRequestObj.finished) return;
        if(isFusionEngine && (this.pV[profile] !== profileObj || this.currentFen !== oldestUnfinishedCalcRequestObj.fen
            || fusionMoves !== oldestUnfinishedCalcRequestObj.fusionMoves)) return;

        if(
            markingLimit !== 0
            && !oldestUnfinishedCalcRequestObj.finished
            && (reportedMoves.length >= markingLimit || profileObj.pastMoveObjects.length >= markingLimit)
            && (!onlyShowTopMoves || (!this.suggestionMix?.filtersBooks(profile)
                && isSearchInfinite && !isMovetimeLimited
                && !oldestUnfinishedCalcRequestObj.rodentNodeLimited))
            && !this.pV[profile].onlyShowWarningMoves // all lines are needed first, so wait for the final result
            && (!isDelayActive || (calculationTimeElapsed > moveDisplayDelay)) // handle visual delay, do not show move if time elapsed is too low
            && (!this.CommLink.analysisFinished || (!oldestUnfinishedCalcRequestObj.finished
                && this.currentFen === oldestUnfinishedCalcRequestObj.fen && this.pV[profile] === profileObj))
        ) {
            this.displayMoves(topMoveObjects, profile);
        }
    }

    if(isBestmove) {
        const retry = illegalRoot && !profileObj.pendingCalculationRequest && !oldestUnfinishedCalcRequestObj.stopRequested
            && oldestUnfinishedCalcRequestObj.legalRootMoves.size && oldestUnfinishedCalcRequestObj.screenRetry;
        finishOldestUnfinishedCalculation();

        if(!oldestUnfinishedCalcRequestObj || !isMessageForCurrentFen) return;

        if(illegalRoot) {
            console.warn('[Screenshare] Discarded illegal bestmove:', data.bestmove);
            setProfileBubbleStatus('warning', profile, 'Engine returned an illegal move.');
            await this.suggestionMix?.failed(profile, oldestUnfinishedCalcRequestObj);
            this.CommLink.analysisFailed?.(profile, oldestUnfinishedCalcRequestObj, 'engine returned an illegal move');
            if(retry && !this.instanceClosed && this.pV[profile] === profileObj && this.currentFen === oldestUnfinishedCalcRequestObj.fen
                && profileObj.pendingCalculations.at(-1) === oldestUnfinishedCalcRequestObj)
                await this.calculateBestMoves(this.currentFen, retry);
            return;
        }
        const bestmove = String(data.bestmove ?? '').trim();

        if(!bestmove || ['0000', '0', '(none)', 'none'].includes(bestmove)) {
            await this.suggestionMix?.failed(profile, oldestUnfinishedCalcRequestObj);
            if(oldestUnfinishedCalcRequestObj.fusionFailure) {
                this.Interface.removeMarkings(profile, 'Fusion human policy unavailable for allowed legal moves');
                updatePipHints(this, profile, { moveObjects: [] });
                setProfileBubbleStatus(oldestUnfinishedCalcRequestObj.stopRequested ? 'idle' : 'warning', profile,
                    oldestUnfinishedCalcRequestObj.fusionFailure);
                this.CommLink.analysisFailed?.(profile, oldestUnfinishedCalcRequestObj, oldestUnfinishedCalcRequestObj.fusionFailure);
                return;
            }
            const terminal = oldestUnfinishedCalcRequestObj.annotationScore || oldestUnfinishedCalcRequestObj.primaryScore;

            if(terminal) {
                const fen = this.currentFen;
                const analyzedColor = oldestUnfinishedCalcRequestObj.analyzedColor ?? oldestUnfinishedCalcRequestObj.fen?.split(' ')[1];
                const evaluation = evaluationForPlayer(terminal.score, terminal.mate, analyzedColor, await this.getPlayerColor(profile));
                const humanEvaluation = evaluationForPlayer(terminal.score, terminal.mate, analyzedColor, this.getHumanPlayerColor());

                if(evaluation && this.currentFen === fen && this.pV[profile] === profileObj) {
                    if(!this.isLearningProfile(profile)
                        && oldestUnfinishedCalcRequestObj.annotationEligible && !oldestUnfinishedCalcRequestObj.stopRequested) {
                        updatePipHints(this, profile, { moveObjects: [],
                            terminalOutcome: evaluation.playerEvaluation > 0 ? 'winning'
                                : evaluation.playerEvaluation < 0 ? 'losing' : 'draw' });
                    }
                    if(humanEvaluation) {
                        annotateEvaluation.call(this, humanEvaluation.playerEvaluation, fen, profile).catch(console.error);
                    }
                }
            }

            setProfileBubbleStatus('idle', profile, 'Idle, engine returned no legal move.');
            this.CommLink.analysisFailed?.(profile, oldestUnfinishedCalcRequestObj, 'engine returned no legal move');

            return;
        }

        // Use one completed primary evaluation per position. Re-evaluating after an engine
        // switch must not feed back into another switch on the very same position.
        const fen = this.currentFen;
        const primaryScore = oldestUnfinishedCalcRequestObj?.primaryScore;
        const playerColor = await this.getPlayerColor();

        if(this.pV[profile] !== profileObj || this.currentFen !== fen) return;

        const completedEvaluation = primaryScore && evaluationForPlayer(primaryScore.score, primaryScore.mate,
            oldestUnfinishedCalcRequestObj.analyzedColor ?? oldestUnfinishedCalcRequestObj.fen?.split(' ')[1],
            playerColor);
        const evaluation = completedEvaluation?.playerEvaluation;
        const annotationScore = oldestUnfinishedCalcRequestObj.annotationScore;
        const annotation = annotationScore && evaluationForPlayer(annotationScore.score, annotationScore.mate,
            oldestUnfinishedCalcRequestObj.analyzedColor, this.getHumanPlayerColor());

        if(isMessageForCurrentFen && annotation) {
            annotateEvaluation.call(this, annotation.playerEvaluation, fen, profile).catch(error => console.warn('[Audio] Evaluation annotation failed:', error));
        }

        const shouldUpdateDynamicContext = isMessageForCurrentFen
            && Number.isFinite(evaluation) && this.dynamicEvaluationFen !== fen;

        if(shouldUpdateDynamicContext) {
            this.dynamicEvaluationFen = fen;
            setDynamicSettingsContext(this.instanceID, fen, { evaluation, playerColor });
            // A missing/older userscript can take three 1.5s attempts to reply.
            // Notify it independently; completed suggestions must not wait for that reply.
            this.CommLink.commands.updateDynamicContext({ evaluation, fen }).catch(console.error);
        }

        setProfileBubbleStatus('idle', profile, 'Idle, calculated best moves successfully!');

        if(isMessageForCurrentFen) {
            const lastData = oldestUnfinishedCalcRequestObj.fusionPrimaryData
                ?? oldestUnfinishedCalcRequestObj.lastData ?? {};

            SEND_WEBHOOK({
                instanceId: this.instanceID,
                profile,
                site: this.domain,
                variant: this.activeVariant,
                engine: this.pV[profile].useExternalChessEngine ? 'External' : await this.getEngineName(profile),
                bestMove: data.bestmove,
                evaluation: lastData.cp,
                fen: oldestUnfinishedCalcRequestObj?.fen,
                depth: lastData.depth,
                seldepth: lastData.seldepth,
                nodes: lastData.nodes,
                time: lastData.time,
                calculationTime: calculationTimeElapsed,
                nps: lastData.nps,
                hashfull: lastData.hashfull,
                tbhits: lastData.tbhits,
                multipv: lastData.multipv,
                mate: lastData.mate,
                pv: lastData.pv,
                currmove: lastData.currmove,
                currmovenumber: lastData.currmovenumber,
                engineOutput: msg
            }).catch(console.error);
        }

        let displayScheduled = false;
        if(isMessageForCurrentFen) {
            const markingLimit = profileObj.multiPV;
            const moveDisplayDelay = await this.getConfigValue(this.configKeys.moveDisplayDelay, profile);

            if(this.pV[profile] !== profileObj || this.currentFen !== fen || this.instanceClosed) return;

            const isDelayActive = moveDisplayDelay && moveDisplayDelay > 0;

            let topMoveObjects = isFusionEngine
                ? oldestUnfinishedCalcRequestObj.fusionMoves?.slice(0, markingLimit) ?? []
                : profileObj.onlyShowWarningMoves ? GET_LATEST_RANKED_MOVES((profileObj.pastMoveObjects ?? [])
                    .filter(move => !oldestUnfinishedCalcRequestObj.legalRootMoves || move.positionFen === fen))
                : oldestUnfinishedCalcRequestObj.legalRootMoves || oldestUnfinishedCalcRequestObj.eloeyeMoves?.size
                ? [...(oldestUnfinishedCalcRequestObj.eloeyeMoves?.values() || [])].sort((a, b) => a.ranking - b.ranking).slice(0, markingLimit)
                : profileObj.pastMoveObjects?.slice(markingLimit * -1);

            if(topMoveObjects?.length === 0) {
                topMoveObjects = [];
                if(parsedMove) topMoveObjects.push(parsedMove);
            } else {
                topMoveObjects = GET_UNIQUE_MOVES(topMoveObjects)?.[0];
            }

            if(parsedMove && topMoveObjects[0]?.playerUci !== parsedMove.playerUci) {
                const index = topMoveObjects.findIndex(move => move.playerUci === parsedMove.playerUci);
                const primary = index >= 0 ? topMoveObjects.splice(index, 1)[0] : parsedMove;
                const remaining = index >= 0 ? topMoveObjects : topMoveObjects.filter(move => move.ranking !== 1);
                topMoveObjects = [primary, ...remaining].slice(0, markingLimit);
            }

            // Replace stale secondary/future arrows without repeating speech or
            // Auto Move when this primary suggestion is already displayed.
            const silent = profileObj.activeGuiMoveMarkings.length > 0
                && profileObj.hintCandidates?.fen === fen
                && profileObj.hintCandidates.moves[0]?.playerUci === topMoveObjects[0]?.playerUci;
            const engineName = await this.getEngineName(profile);

            if(this.pV[profile] !== profileObj || this.currentFen !== fen || this.instanceClosed
                || oldestUnfinishedCalcRequestObj.legalRootMoves && profileObj.pendingCalculations.at(-1) !== oldestUnfinishedCalcRequestObj) return;

            if(isLc0Engine(engineName) || profileObj.engineNodes > 0) {
                updatePipData({ nodes: this.isLearningProfile(profile) ? oldestUnfinishedCalcRequestObj.lastData?.nodes ?? 0 : profileObj.engineNodes,
                    goalDepth: null }, this, profile);
            } else {
                // Keep the last reported depth, not the configured search limit.
                updatePipData({ goalNodes: null }, this, profile);
            }

            if(isDelayActive && markingLimit !== 0) {
                displayScheduled = true;
                const timeElapsed = oldestUnfinishedCalcRequestObj?.startedAt
                    ? Date.now() - oldestUnfinishedCalcRequestObj.startedAt : calculationTimeElapsed;
                const remainingDelay = Math.max(0, moveDisplayDelay - timeElapsed);

                setTimeout(async () => {
                    if(!this.instanceClosed && this.pV[profile] === profileObj
                        && fen === this.currentFen && !this.isEngineCalculating(profile)
                        && (!oldestUnfinishedCalcRequestObj.legalRootMoves || profileObj.pendingCalculations.at(-1) === oldestUnfinishedCalcRequestObj)) {
                        try {
                            await this.displayMoves(topMoveObjects, profile, false, silent);
                            await this.suggestionMix?.finished(profile, oldestUnfinishedCalcRequestObj);
                            this.CommLink.analysisFinished?.(profile, oldestUnfinishedCalcRequestObj);
                        } catch(error) {
                            console.error(error);
                            await this.suggestionMix?.failed(profile, oldestUnfinishedCalcRequestObj);
                            this.CommLink.analysisFailed?.(profile, oldestUnfinishedCalcRequestObj, error.message);
                        }
                    }
                }, remainingDelay);
            } else {
                if(markingLimit !== 0)
                    await this.displayMoves(topMoveObjects, profile, false, silent);
            }
        }

        // Applying evaluation-based settings can reload an engine and wait for UCI options.
        // Do this after rendering (or scheduling the explicit delay), not before suggestions.
        if(shouldUpdateDynamicContext && !this.instanceClosed
            && this.pV[profile] === profileObj && this.currentFen === fen) {
            await this.syncDynamicSettings();
        }
        if(!displayScheduled) {
            await this.suggestionMix?.finished(profile, oldestUnfinishedCalcRequestObj);
            this.CommLink.analysisFinished?.(profile, oldestUnfinishedCalcRequestObj);
        }
    }

    const variantStartposFen = data['Fen:'];

    if(variantStartposFen) profileObj.variantStartposFen = variantStartposFen;

    if(msg === 'uciok') {
        await profileObj.uciOptionRegistrations;

        if(this.pV[profile] !== profileObj || this.instanceClosed) return;

        setDynamicOptionsReady(profile, this.instanceID);

        const waitsForFairyStartup = isBuiltInFairyEngine(profileObj);

        if(waitsForFairyStartup) return;

        setTimeout(() => { // wait a bit for potential variantStartposfen
            if(this.instanceClosed || this.pV[profile] !== profileObj) return;

            const startPosFen = profileObj.variantStartposFen;
            const startPos = startPosFen || this.currentFen || this.defaultStartpos;
            const dimensions = GET_BOARD_DIMENSIONS_FROM_FEN(startPos);

            const waitForChessgroundLoad = setInterval(() => {
                const isStale = this.instanceClosed || this.pV[profile] !== profileObj;

                if(isStale) {
                    clearInterval(waitForChessgroundLoad);
                    return;
                }

                if(window?.ChessgroundX) {
                    clearInterval(waitForChessgroundLoad);

                    this.setupEnvironment(startPos, dimensions).catch(console.error);
                    delete profileObj.variantStartposFen;
                }
            }, 5);
        }, 50);
    }
}