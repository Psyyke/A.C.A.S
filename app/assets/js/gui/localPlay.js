import { Chess } from '../../engines/libraries/chessjs/chess.js';
import { highlightSettingElem } from '../gui.js';
import { createInstance } from '../instanceManager.js';
import { localPlayBtn, screenBoardStatusElem, learningModeInput } from './elementDeclarations.js';
import { LOCAL_PLAY_DOMAIN, localPlayText } from './localPlayTranslations.js';
import { localPlaySounds } from './localPlaySounds.js';

const MOVE_BEAT_MS = 220;
const INFINITE_SETTLE_MS = 1200;
const MANUAL_ENGINE_MOVE_DELAY_MS = 1000;
const PREMOVE_DELAY_MS = 40;

let activeSession = null;
let screenBoardRunning = false;

function syncLocalPlayButton() {
    if(!localPlayBtn) return;
    const hardDisabled = screenBoardRunning || Boolean(activeSession && !activeSession.closed);
    const learningBlocked = !hardDisabled && Boolean(learningModeInput?.checked);
    localPlayBtn.disabled = hardDisabled;
    localPlayBtn.setAttribute('aria-disabled', String(hardDisabled || learningBlocked));
}

document.addEventListener('acas-screen-board-state', event => {
    screenBoardRunning = Boolean(event.detail?.running);
    syncLocalPlayButton();
});

document.addEventListener('acas-learning-mode-state', () => {
    syncLocalPlayButton();
});

function colorWord(color) {
    return color === 'w' ? 'white' : 'black';
}

function textDirection() {
    return typeof FULL_TRANS_OBJ === 'undefined' ? 'auto' : FULL_TRANS_OBJ?.textDirection ?? 'auto';
}

function legalDests(chess) {
    const dests = new Map();
    for(const move of chess.moves({ verbose: true })) {
        let list = dests.get(move.from);
        if(!list) {
            list = [];
            dests.set(move.from, list);
        }
        if(!list.includes(move.to)) list.push(move.to);
    }
    return dests;
}

function parseUci(uci) {
    if(typeof uci !== 'string') return null;
    const trimmed = uci.trim().toLowerCase();
    if(!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(trimmed)) return null;
    return {
        from: trimmed.slice(0, 2),
        to: trimmed.slice(2, 4),
        promotion: trimmed[4] || undefined
    };
}

function normalizeCastleTarget(chess, from, to) {
    const piece = chess.get(from);
    if(piece?.type === 'k') {
        const castleMap = { e1h1: 'g1', e1a1: 'c1', e8h8: 'g8', e8a8: 'c8' };
        if(castleMap[`${from}${to}`]) return castleMap[`${from}${to}`];
    }
    return to;
}

function isLegalMoveForTurn(chess, move) {
    if(!move?.from || !move?.to) return false;
    const target = normalizeCastleTarget(chess, move.from, move.to);
    const promo = move.promotion ? move.promotion.toLowerCase() : null;
    return chess.moves({ verbose: true }).some(legal =>
        legal.from === move.from
        && legal.to === target
        && (!legal.promotion || !promo || legal.promotion === promo)
    );
}

function extractMoveFromObj(mObj) {
    if(!mObj) return null;
    if(typeof mObj.playerUci === 'string') {
        const parsed = parseUci(mObj.playerUci);
        if(parsed) return parsed;
    }
    if(Array.isArray(mObj.player) && mObj.player.length >= 2) {
        const from = String(mObj.player[0] || '').toLowerCase();
        const to = String(mObj.player[1] || '').toLowerCase();
        const promo = mObj.player[2] || mObj.playerPromotion || mObj.promotion || undefined;
        return parseUci(`${from}${to}${promo || ''}`);
    }
    if(typeof mObj.uci === 'string') return parseUci(mObj.uci);
    if(typeof mObj.from === 'string' && typeof mObj.to === 'string') {
        return parseUci(`${mObj.from}${mObj.to}${mObj.promotion || ''}`);
    }
    return null;
}

class LocalPlayTransport {
    constructor(session) {
        this.session = session;
        this.commands = {};
        this.closed = false;
        this.receiver = null;
    }

    expectProfiles(fen, profiles) {
        if(this.closed) return;
        this.session.onExpectProfiles(fen, profiles);
    }

    analysisStarted(profile, calculation) {
        if(this.closed) return;
        this.session.onAnalysisStarted(profile, calculation);
    }

    analysisFinished(profile, calculation) {
        if(this.closed) return;
        this.session.onAnalysisFinished(profile, calculation);
    }

    analysisFailed(profile, calculation) {
        if(this.closed) return;
        this.session.onAnalysisFinished(profile, calculation);
    }

    registerSendCommand(name) {
        this.commands[name] = async () => {
            if(this.closed) return false;
            switch(name) {
                case 'getBoardState': return this.session.state;
                case 'getFen': return this.session.state[5];
                case 'ping': return true;
                default: return true;
            }
        };
    }

    registerListener(id, handler) {
        this.receiver = handler;
    }

    kill() {
        this.closed = true;
        this.receiver = null;
    }
}

class LocalPlaySession {
    constructor({ humanColor = 'w', onClose } = {}) {
        this.onClose = onClose;
        this.id = `local-play-${crypto.randomUUID()}`;
        this.humanColor = humanColor === 'b' ? 'b' : 'w';
        this.engineColor = this.humanColor === 'w' ? 'b' : 'w';
        this.chess = new Chess();
        this.revision = 1;
        this.syncNonce = 0;
        this.turnStartedAt = Date.now();
        this.history = [[this.chess.fen(), null, null, null, null]];
        this.lastMove = null;
        this.state = this.buildState();
        this.closed = false;
        this.instance = null;

        this.interfaceHooked = false;
        this.mountedElem = null;
        this.controlButtons = [];
        this.undoBtn = null;
        this.hookedBoard = null;
        this.hookedBoardElem = null;
        this.boardEventCleanups = [];

        this.ownerProfiles = new Set();
        this.expectedConfigs = new Map();
        this.expectProfilesReceived = false;
        this.activeSearches = new Map();
        this.candidatesByProfile = new Map();
        this.bookCandidatesByProfile = new Map();
        this.analysisFen = this.chess.fen();
        this.manualEngineMoveAllowed = false;
        this.notifiedGameOverFen = null;

        this.playTimer = null;
        this.infiniteSettleTimer = null;
        this.manualMoveTimer = null;
        this.premoveTimer = null;

        this.transport = new LocalPlayTransport(this);
        this.heartbeat = setInterval(() => this.tick(), 500);
    }

    buildState() {
        // Flipped profile roles: playerColor is the A.C.A.S config side (enemy of the human),
        // while boardOrientation keeps the human's pieces at the bottom.
        return [
            1,
            this.revision,
            this.engineColor,
            this.humanColor,
            this.chess.turn(),
            this.chess.fen(),
            this.history.map(item => [...item])
        ];
    }

    async start() {
        const instance = await createInstance(LOCAL_PLAY_DOMAIN, this.id, 'chess', this.transport);
        if(this.closed) {
            instance?.close?.();
            return false;
        }
        if(!instance) {
            this.close();
            if(typeof toast !== 'undefined') toast.warning(localPlayText('startFailed'));
            return false;
        }
        this.instance = instance;

        // Hook setupEnvironment so controls and board interaction mount immediately with zero delay.
        const origSetup = instance.setupEnvironment.bind(instance);
        instance.setupEnvironment = async (...args) => {
            const res = await origSetup(...args);
            if(!this.closed) this.attachHooks();
            return res;
        };

        this.attachHooks();

        // If every profile has its engine disabled, uciok won't fire — open the playable board directly.
        try {
            const profiles = await GET_PROFILES(this.id);
            if(!this.closed && !instance.instanceClosed && !instance.environmentSetupRun
                && !profiles?.some(p => p?.config?.engineEnabled)) {
                await instance.setupEnvironment(this.chess.fen(), [8, 8]);
            }
        } catch(error) {
            console.warn('[LocalPlay] Profile startup check failed:', error);
        }

        return true;
    }

    tick() {
        if(this.closed) return;
        const entry = window.AcasInstances?.find(item => item.id === this.id);
        if(entry) entry.date = Date.now();
        if(this.instance?.instanceClosed) {
            this.close();
            return;
        }
        if(this.instance) this.attachHooks();
    }

    attachHooks() {
        const instance = this.instance;
        if(!instance || this.closed) return;

        if(!this.interfaceHooked && instance.Interface) {
            this.interfaceHooked = true;
            const iface = instance.Interface;
            const origMarkMoves = iface.markMoves?.bind(iface);
            if(origMarkMoves) {
                iface.markMoves = async (moveObjArr, profile, ...rest) => {
                    const fenBefore = this.chess.fen();
                    const res = await origMarkMoves(moveObjArr, profile, ...rest);
                    if(!this.closed && this.chess.fen() === fenBefore) {
                        await this.onEngineMoves(moveObjArr, profile, fenBefore);
                    }
                    return res;
                };
            }
            const origDisplayBooks = iface.displayBookMoves?.bind(iface);
            if(origDisplayBooks) {
                iface.displayBookMoves = async (bookMoves, profile, ...rest) => {
                    const fenBefore = this.chess.fen();
                    const res = await origDisplayBooks(bookMoves, profile, ...rest);
                    if(!this.closed && this.chess.fen() === fenBefore) {
                        await this.onBookMoves(bookMoves, profile, fenBefore);
                    }
                    return res;
                };
            }
        }

        if(instance.instanceElem && this.mountedElem !== instance.instanceElem) {
            this.mountControls(instance.instanceElem);
        }

        if(instance.chessground && this.hookedBoard !== instance.chessground) {
            this.hookBoard(instance.chessground, instance.instanceElem);
        }
    }

    mountControls(instanceElem) {
        this.mountedElem = instanceElem;
        this.controlButtons = [];
        this.undoBtn = null;

        instanceElem.classList.add('acas-local-play');

        const buttonsRow = instanceElem.querySelector('.instance-buttons');
        if(!buttonsRow) return;

        // Avoid duplicates if anything re-runs on the same element.
        buttonsRow.querySelectorAll('.local-play-btn').forEach(btn => btn.remove());

        const specs = [
            { action: 'undo', labelKey: 'undo', titleKey: 'undoTitle' },
            { action: 'flip', labelKey: 'flip', titleKey: 'flipTitle' },
            { action: 'new', labelKey: 'newGame', titleKey: 'newGameTitle' },
            { action: 'close', labelKey: 'close', titleKey: 'closeTitle' }
        ];

        for(const spec of specs) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'acas-fancy-button local-play-btn';
            btn.dataset.localPlayAction = spec.action;
            btn.dataset.labelKey = spec.labelKey;
            btn.dataset.titleKey = spec.titleKey;
            btn.onclick = () => this.handleControlAction(spec.action);
            buttonsRow.appendChild(btn);
            this.controlButtons.push(btn);
            if(spec.action === 'undo') this.undoBtn = btn;
        }

        this.updateControlLabels();
        this.updateControls();
    }

    handleControlAction(action) {
        localPlaySounds.unlock();
        if(action === 'undo') this.undo();
        else if(action === 'flip') this.flip();
        else if(action === 'new') this.resetGame();
        else if(action === 'close') this.close();
    }

    updateControlLabels() {
        const dir = textDirection();
        for(const btn of this.controlButtons) {
            btn.textContent = localPlayText(btn.dataset.labelKey);
            btn.title = localPlayText(btn.dataset.titleKey);
            btn.dir = dir;
        }
        const domainElem = this.mountedElem?.querySelector('.instance-domain');
        if(domainElem) {
            domainElem.textContent = localPlayText('name');
            domainElem.dir = dir;
        }
        this.mountedElem?.querySelector('.instance-buttons')?.dispatchEvent(new Event('scroll'));
    }

    updateControls() {
        if(this.undoBtn) {
            this.undoBtn.disabled = this.history.length <= 1;
        }
    }

    cleanupBoardListeners() {
        this.boardEventCleanups.forEach(fn => fn());
        this.boardEventCleanups = [];
        this.hookedBoardElem = null;
    }

    hookBoard(cg, instanceElem) {
        this.cleanupBoardListeners();
        this.hookedBoard = cg;

        const chessgroundElem = instanceElem?.querySelector('.chessground-x');
        if(chessgroundElem) {
            this.hookedBoardElem = chessgroundElem;
            const onPointerDown = event => this.onBeforeBoardPointerDown(event);
            const onTouchMove = event => {
                if(event.touches?.length === 1 && event.cancelable) event.preventDefault();
            };

            chessgroundElem.addEventListener('mousedown', onPointerDown, { capture: true });
            chessgroundElem.addEventListener('touchstart', onPointerDown, { capture: true, passive: true });
            chessgroundElem.addEventListener('touchmove', onTouchMove, { passive: false });

            this.boardEventCleanups.push(
                () => chessgroundElem.removeEventListener('mousedown', onPointerDown, { capture: true }),
                () => chessgroundElem.removeEventListener('touchstart', onPointerDown, { capture: true, passive: true }),
                () => chessgroundElem.removeEventListener('touchmove', onTouchMove, { passive: false })
            );
        }

        const origSet = cg.set.bind(cg);
        this.origBoardSet = origSet;
        cg.set = config => {
            const result = origSet(config);
            if(!this.closed && !this._syncingBoard) {
                this.syncBoardInteraction(origSet, { clearShapes: false });
            }
            return result;
        };

        this.syncBoardInteraction(origSet, { clearShapes: false });
        this.armManualEngineMoveTimer();
    }

    onBeforeBoardPointerDown(event) {
        if(event.target?.closest?.('.pena-variation, .pena-variation-actions')) return;
        const cg = this.instance?.chessground;
        if(!cg || this.closed) return;
        localPlaySounds.unlock();

        // Always clear memoized bounds so square hits stay exact after any header/layout change.
        cg.state?.dom?.bounds?.clear?.();

        if(event.button === 2 || event.shiftKey) return;
        if(this.chess.game_over()) return;

        if(this.chess.turn() === this.engineColor && this.manualEngineMoveAllowed) {
            const pos = event.touches?.[0]
                ? [event.touches[0].clientX, event.touches[0].clientY]
                : [event.clientX, event.clientY];
            const sq = cg.getKeyAtDomPos(pos);
            if(!sq) return;

            const selected = cg.state.selectable?.selected;
            const dests = legalDests(this.chess);
            const selectedPiece = typeof selected === 'string' ? this.chess.get(selected) : null;
            const clickedPiece = this.chess.get(sq);

            const isManualDest = selectedPiece?.color === this.engineColor
                && dests.get(selected)?.includes(sq);
            const isManualPiece = clickedPiece?.color === this.engineColor;

            if(isManualDest || isManualPiece) {
                cg.state.movable.color = colorWord(this.engineColor);
                cg.state.movable.dests = dests;
            } else {
                cg.state.movable.color = colorWord(this.humanColor);
                cg.state.movable.dests = new Map();
            }
        }
    }

    syncBoardInteraction(setFn = null, { clearShapes = false } = {}) {
        const cg = this.instance?.chessground;
        if(!cg || this.closed) return;

        const apply = setFn || this.origBoardSet || cg.set.bind(cg);
        const over = this.chess.game_over();
        const humanTurn = !over && this.chess.turn() === this.humanColor;
        const turnWord = colorWord(this.chess.turn());
        const humanWord = colorWord(this.humanColor);
        const targetPlacement = this.chess.fen().split(' ')[0];
        const needsFen = cg.getFen() !== targetPlacement;
        const prevShapes = clearShapes ? [] : [...(cg.state.drawable?.shapes || [])];

        const config = {
            orientation: humanWord,
            turnColor: turnWord,
            check: this.chess.in_check(),
            lastMove: this.lastMove || undefined,
            blockTouchScroll: true,
            disableContextMenu: true,
            animation: { enabled: true, duration: 150 },
            selectable: { enabled: !over },
            draggable: { enabled: !over, showGhost: true },
            premovable: {
                enabled: !over,
                showDests: true,
                castle: true
            },
            drawable: {
                enabled: true,
                visible: true,
                eraseOnClick: true,
                defaultSnapToValidMove: true
            },
            movable: {
                free: false,
                rookCastle: true,
                color: over ? undefined : humanWord,
                dests: humanTurn ? legalDests(this.chess) : new Map(),
                showDests: true,
                events: {
                    after: (orig, dest) => this.onBoardMove(orig, dest)
                }
            }
        };

        if(needsFen) config.fen = this.chess.fen();

        this.mountedElem?.classList?.toggle('local-play-over', over);
        this._syncingBoard = true;
        try {
            apply(config);
            if(clearShapes) {
                cg.setShapes([]);
            } else if(needsFen && prevShapes.length) {
                cg.setShapes(prevShapes);
            }
            if(over) cg.cancelPremove();
            cg.state?.dom?.bounds?.clear?.();
        } finally {
            this._syncingBoard = false;
        }
    }

    tryChessMove(orig, dest, promotion = 'q') {
        const target = normalizeCastleTarget(this.chess, orig, dest);
        return this.chess.move({
            from: orig,
            to: target,
            promotion: promotion || 'q'
        });
    }

    gameOverText() {
        if(this.chess.in_checkmate()) {
            const winner = this.chess.turn() === 'w' ? 'b' : 'w';
            return winner === this.humanColor
                ? localPlayText('checkmateWin')
                : localPlayText('checkmateLoss');
        }
        if(this.chess.in_stalemate()) return localPlayText('stalemate');
        if(this.chess.in_threefold_repetition()) return localPlayText('repetition');
        if(this.chess.insufficient_material()) return localPlayText('insufficientMaterial');
        if(this.chess.in_draw()) return localPlayText('draw');
        return null;
    }

    notifyGameOver() {
        const fen = this.chess.fen();
        if(this.notifiedGameOverFen === fen) return;
        const message = this.gameOverText();
        if(!message) return;
        this.notifiedGameOverFen = fen;
        if(typeof toast !== 'undefined') toast.message(message, 5000);
    }

    clearTimers() {
        if(this.playTimer) { clearTimeout(this.playTimer); this.playTimer = null; }
        if(this.infiniteSettleTimer) { clearTimeout(this.infiniteSettleTimer); this.infiniteSettleTimer = null; }
        if(this.manualMoveTimer) { clearTimeout(this.manualMoveTimer); this.manualMoveTimer = null; }
        if(this.premoveTimer) { clearTimeout(this.premoveTimer); this.premoveTimer = null; }
    }

    armManualEngineMoveTimer() {
        if(this.manualMoveTimer) {
            clearTimeout(this.manualMoveTimer);
            this.manualMoveTimer = null;
        }
        this.manualEngineMoveAllowed = false;
        if(this.closed || this.chess.game_over() || this.chess.turn() !== this.engineColor) return;

        const fenAtTurnStart = this.chess.fen();
        this.manualMoveTimer = setTimeout(() => {
            this.manualMoveTimer = null;
            if(this.closed || this.chess.game_over()
                || this.chess.fen() !== fenAtTurnStart
                || this.chess.turn() !== this.engineColor) return;
            this.manualEngineMoveAllowed = true;
        }, MANUAL_ENGINE_MOVE_DELAY_MS);
    }

    resetPendingAnalysis() {
        this.clearTimers();
        this.ownerProfiles.clear();
        this.expectedConfigs.clear();
        this.expectProfilesReceived = false;
        this.activeSearches.clear();
        this.candidatesByProfile.clear();
        this.bookCandidatesByProfile.clear();
        this.analysisFen = this.chess.fen();
    }

    async pushStateToInstance({ orientationChanged = false, isNewMatch = false, clearShapes = false, forceResync = false } = {}) {
        const nonce = ++this.syncNonce;
        this.revision += 1;
        this.turnStartedAt = Date.now();
        this.state = this.buildState();
        this.resetPendingAnalysis();

        if(orientationChanged) {
            await Promise.resolve(this.transport.receiver?.({
                command: 'updateBoardOrientation',
                data: this.humanColor
            })).catch(err => console.error('[LocalPlay] Orientation sync failed:', err));
            if(this.closed || this.syncNonce !== nonce) return;
        }

        this.syncBoardInteraction(null, { clearShapes });
        this.updateControls();
        this.armManualEngineMoveTimer();

        if(this.chess.game_over()) {
            this.notifyGameOver();
        } else {
            this.notifiedGameOverFen = null;
        }

        if(isNewMatch) {
            if(this.instance?.newMatchPromise) {
                await this.instance.newMatchPromise.catch(() => {});
                if(this.closed || this.syncNonce !== nonce) return;
            }
            await Promise.resolve(this.transport.receiver?.({
                command: 'newMatchStarted',
                data: this.state
            })).catch(err => console.error('[LocalPlay] New match sync failed:', err));
        } else {
            if(forceResync && this.instance?.Interface) {
                this.instance.Interface.lastAcceptedBasicFen = null;
            }
            await Promise.resolve(this.transport.receiver?.({
                command: 'updateBoardFen',
                data: this.state
            })).catch(err => console.error('[LocalPlay] Position sync failed:', err));
        }
    }

    onBoardMove(orig, dest) {
        if(this.closed || this.chess.game_over()) return;

        const turn = this.chess.turn();
        const isHumanTurn = turn === this.humanColor;
        const isManualEngineTurn = turn === this.engineColor && this.manualEngineMoveAllowed;
        if(!isHumanTurn && !isManualEngineTurn) {
            this.syncBoardInteraction();
            return;
        }

        const move = this.tryChessMove(orig, dest, 'q');
        if(!move) {
            this.syncBoardInteraction();
            return;
        }

        // Human move time is the opponent move time from A.C.A.S's profile perspective.
        const opponentMoveTime = isHumanTurn
            ? Math.max(1, Date.now() - this.turnStartedAt)
            : null;

        if(isManualEngineTurn) {
            this.instance?.chessground?.cancelPremove?.();
        }

        this.lastMove = [move.from, move.to];
        this.history.push([this.chess.fen(), move.from, move.to, move.promotion || null, opponentMoveTime]);
        localPlaySounds.playForMove(this.chess, move, { isHumanMove: isHumanTurn, humanColor: this.humanColor });
        this.pushStateToInstance({ clearShapes: false });
    }

    async isEngineOwnerProfile(profileName) {
        if(!profileName || !this.instance || this.closed) return false;
        if(this.instance.isLearningProfile?.(profileName)) return false;
        const color = await this.instance.getPlayerColor(profileName);
        return String(color || '').toLowerCase()[0] === this.engineColor;
    }

    onExpectProfiles(fen, profiles) {
        if(this.closed || fen !== this.chess.fen() || this.chess.turn() !== this.engineColor) return;
        if(this.analysisFen !== fen) this.resetPendingAnalysis();

        const owners = (profiles || []).filter(p =>
            p?.name
            && p.config?.engineEnabled
            && !p.config?.learningMode
            && !p.config?.movesOnDemand
            && !p.config?.reverseSide
        );

        this.ownerProfiles = new Set(owners.map(p => p.name));
        this.expectedConfigs = new Map(owners.map(p => [p.name, p.config || {}]));
        this.expectProfilesReceived = true;

        for(const name of [...this.activeSearches.keys()]) {
            if(!this.ownerProfiles.has(name)) this.activeSearches.delete(name);
        }

        this.maybeScheduleMoveCommit();
    }

    onAnalysisStarted(profile, calculation) {
        if(this.closed || !calculation || calculation.fen !== this.chess.fen()) return;
        if(this.chess.turn() !== this.engineColor) return;

        // Synchronous check when profile was announced by expectProfiles; fallback check otherwise.
        if(this.expectProfilesReceived && !this.ownerProfiles.has(profile)) return;

        const cfg = this.expectedConfigs.get(profile);
        const hasTimeLimit = Boolean(calculation.engineMovetime) || (Number(cfg?.maxMovetime) > 0);
        const isUncappedInfinite = Boolean(calculation.isSearchInfinite) && !hasTimeLimit;

        this.ownerProfiles.add(profile);
        this.activeSearches.set(profile, {
            calculation,
            isUncappedInfinite,
            finished: false
        });
        if(!isUncappedInfinite && this.playTimer) {
            clearTimeout(this.playTimer);
            this.playTimer = null;
        }
    }

    onAnalysisFinished(profile, calculation) {
        if(this.closed || !calculation || calculation.fen !== this.chess.fen()) return;
        if(this.chess.turn() !== this.engineColor) return;

        const search = this.activeSearches.get(profile);
        if(search && search.calculation === calculation) {
            search.finished = true;
        }
        this.maybeScheduleMoveCommit();
    }

    async onEngineMoves(moveObjArr, profile, fen) {
        if(this.closed || this.chess.game_over() || this.chess.turn() !== this.engineColor || this.chess.fen() !== fen) return;
        if(!await this.isEngineOwnerProfile(profile)) return;
        if(this.closed || this.chess.fen() !== fen || this.chess.turn() !== this.engineColor) return;

        const variables = this.instance?.pV?.[profile];
        const sourceMoves = variables?.onlyShowWarningMoves
            ? (variables.pipWarningMoves || [])
            : (Array.isArray(moveObjArr) ? moveObjArr : []);
        const validMoves = sourceMoves.filter(m =>
            m && !m.isFuture && !m.playerHidden
            && (!m.positionFen || m.positionFen === fen)
        );

        if(!validMoves.length) {
            this.candidatesByProfile.delete(profile);
            return;
        }

        const picked = validMoves.find(m => m.suggestionMix) || validMoves[0];
        const parsed = extractMoveFromObj(picked);
        if(!parsed || !isLegalMoveForTurn(this.chess, parsed)) {
            this.candidatesByProfile.delete(profile);
            return;
        }

        this.candidatesByProfile.set(profile, {
            profile,
            move: parsed,
            suggestionMix: Boolean(picked.suggestionMix),
            mate: Number.isFinite(picked.mate) ? picked.mate : null,
            cp: Number.isFinite(picked.cp) ? picked.cp : null
        });

        this.maybeScheduleMoveCommit();
    }

    async onBookMoves(bookMoves, profile, fen) {
        if(this.closed || this.chess.game_over() || this.chess.turn() !== this.engineColor || this.chess.fen() !== fen) return;
        const profileNames = profile
            ? [profile]
            : [...new Set((bookMoves || []).map(m => m?.profile).filter(Boolean))];

        for(const profileName of profileNames) {
            if(!await this.isEngineOwnerProfile(profileName)) continue;
            if(this.closed || this.chess.fen() !== fen || this.chess.turn() !== this.engineColor) return;

            const variables = this.instance?.pV?.[profileName];
            const displayed = Boolean(variables?.bookMoveMarkings?.length);
            const matching = (bookMoves || []).filter(m =>
                m && (!m.profile || m.profile === profileName)
                && (!m.positionFen || m.positionFen === fen)
                && (!m.fen || m.fen === fen)
            );
            const parsed = displayed ? matching.map(extractMoveFromObj).find(m => isLegalMoveForTurn(this.chess, m)) : null;

            if(!parsed) {
                this.bookCandidatesByProfile.delete(profileName);
                continue;
            }

            this.bookCandidatesByProfile.set(profileName, {
                profile: profileName,
                move: parsed,
                funneled: Boolean(this.instance?.suggestionMix?.filtersBooks(profileName))
            });
        }

        this.maybeScheduleMoveCommit();
    }

    hasFunneledCandidate() {
        for(const c of this.candidatesByProfile.values()) {
            if(c.suggestionMix) return true;
        }
        return false;
    }

    pickBestCandidate() {
        const engineList = [...this.candidatesByProfile.values()];
        const funneledEngine = engineList.find(c => c.suggestionMix);
        if(funneledEngine) return funneledEngine;

        const bookList = [...this.bookCandidatesByProfile.values()];
        const funneledBook = bookList.find(c => c.funneled);
        if(funneledBook) return funneledBook;

        if(engineList.length === 1) return engineList[0];
        if(engineList.length > 1) {
            engineList.sort((a, b) => {
                const aScore = a.mate !== null ? (a.mate > 0 ? 100000 - a.mate : -100000 - a.mate) : (a.cp ?? -99999);
                const bScore = b.mate !== null ? (b.mate > 0 ? 100000 - b.mate : -100000 - b.mate) : (b.cp ?? -99999);
                return bScore - aScore;
            });
            return engineList[0];
        }

        return bookList[0] || null;
    }

    getRemainingBookDelay(candidate) {
        if(!candidate || this.candidatesByProfile.has(candidate.profile)) return 0;
        const cfg = this.expectedConfigs.get(candidate.profile);
        const delayMs = Number(cfg?.moveDisplayDelay) || 0;
        if(delayMs <= 0) return 0;
        const elapsed = Date.now() - this.turnStartedAt;
        return Math.max(0, delayMs - elapsed);
    }

    maybeScheduleMoveCommit() {
        if(this.closed || this.chess.game_over() || this.chess.turn() !== this.engineColor) return;
        if(!this.expectProfilesReceived) return;

        const candidate = this.pickBestCandidate();
        if(!candidate) return;

        const ownerNames = [...this.ownerProfiles];
        for(const name of this.activeSearches.keys()) {
            if(!ownerNames.includes(name)) ownerNames.push(name);
        }

        // Wait for Funneling ("All suggestions") to deliver its single pooled pick before moving.
        const mix = this.instance?.suggestionMix;
        if(mix?.enabled && ownerNames.some(name => mix.handles(name)) && !this.hasFunneledCandidate()) {
            return;
        }

        // Wait if an engine-owner profile is still loading or switching engines (e.g. dynamic settings).
        if(ownerNames.some(name => {
            const pv = this.instance?.pV?.[name];
            return pv && !pv.engineSettingsReady;
        })) {
            return;
        }

        let hasRunningFinite = false;
        let hasRunningInfinite = false;
        for(const name of ownerNames) {
            const search = this.activeSearches.get(name);
            if(search && !search.finished) {
                if(search.isUncappedInfinite) hasRunningInfinite = true;
                else hasRunningFinite = true;
            }
        }

        // Always wait for finite searches (depth, nodes, movetime, maxMovetime, moveDisplayDelay).
        if(hasRunningFinite) return;

        // Uncapped infinite searches never emit bestmove; let them deepen briefly after first suggestion.
        if(hasRunningInfinite) {
            if(!this.infiniteSettleTimer && !this.playTimer) {
                const fenAtArm = this.chess.fen();
                this.infiniteSettleTimer = setTimeout(() => {
                    this.infiniteSettleTimer = null;
                    if(this.closed || this.chess.fen() !== fenAtArm || this.chess.turn() !== this.engineColor) return;
                    this.commitBestEngineMove();
                }, INFINITE_SETTLE_MS);
            }
            return;
        }

        const delay = Math.max(MOVE_BEAT_MS, this.getRemainingBookDelay(candidate));
        this.scheduleMoveCommit(delay);
    }

    scheduleMoveCommit(delayMs) {
        if(this.infiniteSettleTimer) {
            clearTimeout(this.infiniteSettleTimer);
            this.infiniteSettleTimer = null;
        }
        if(this.playTimer) clearTimeout(this.playTimer);
        const fenAtSchedule = this.chess.fen();
        this.playTimer = setTimeout(() => {
            this.playTimer = null;
            if(this.closed || this.chess.fen() !== fenAtSchedule || this.chess.turn() !== this.engineColor) return;
            this.commitBestEngineMove();
        }, delayMs);
    }

    commitBestEngineMove() {
        if(this.closed || this.chess.game_over() || this.chess.turn() !== this.engineColor) return;
        const chosen = this.pickBestCandidate();
        if(!chosen?.move) return;

        const move = this.tryChessMove(chosen.move.from, chosen.move.to, chosen.move.promotion || 'q');
        if(!move) return;

        this.lastMove = [move.from, move.to];
        this.history.push([this.chess.fen(), move.from, move.to, move.promotion || null, null]);
        localPlaySounds.playForMove(this.chess, move, { isHumanMove: false, humanColor: this.humanColor });
        const fenAfterMove = this.chess.fen();
        this.pushStateToInstance({ clearShapes: false });

        // Execute any queued premove cleanly after the engine's move is applied.
        const cg = this.instance?.chessground;
        if(cg?.state?.premovable?.current && !this.chess.game_over() && this.chess.turn() === this.humanColor) {
            this.premoveTimer = setTimeout(() => {
                this.premoveTimer = null;
                if(this.closed || this.chess.game_over()
                    || this.chess.fen() !== fenAfterMove
                    || this.chess.turn() !== this.humanColor) return;
                this.instance?.chessground?.playPremove?.();
            }, PREMOVE_DELAY_MS);
        }
    }

    undo() {
        if(this.closed || this.history.length <= 1) return;
        this.clearTimers();
        this.instance?.chessground?.cancelPremove?.();

        const plies = this.chess.turn() === this.humanColor && this.history.length > 2 ? 2 : 1;
        for(let i = 0; i < plies && this.history.length > 1; i++) {
            this.chess.undo();
            this.history.pop();
        }
        const prev = this.history.at(-1);
        this.lastMove = prev?.[1] && prev?.[2] ? [prev[1], prev[2]] : null;
        this.pushStateToInstance({ clearShapes: true, forceResync: true });
    }

    resetGame() {
        if(this.closed) return;
        this.clearTimers();
        this.instance?.chessground?.cancelPremove?.();
        this.chess.reset();
        this.history = [[this.chess.fen(), null, null, null, null]];
        this.lastMove = null;
        this.pushStateToInstance({ isNewMatch: true, clearShapes: true, forceResync: true });
    }

    flip() {
        if(this.closed) return;
        this.clearTimers();
        this.instance?.chessground?.cancelPremove?.();
        this.humanColor = this.humanColor === 'w' ? 'b' : 'w';
        this.engineColor = this.humanColor === 'w' ? 'b' : 'w';

        const atStart = this.history.length <= 1;
        if(atStart) {
            this.chess.reset();
            this.history = [[this.chess.fen(), null, null, null, null]];
            this.lastMove = null;
        }

        this.pushStateToInstance({
            orientationChanged: true,
            isNewMatch: atStart,
            clearShapes: true,
            forceResync: true
        });
    }

    close() {
        if(this.closed) return;
        this.closed = true;
        localPlaySounds.stopAll();
        this.clearTimers();
        clearInterval(this.heartbeat);
        this.cleanupBoardListeners();
        this.controlButtons.forEach(btn => btn.remove());
        this.controlButtons = [];
        this.undoBtn = null;
        this.mountedElem?.classList?.remove('acas-local-play', 'local-play-over');
        this.mountedElem = null;
        this.transport.kill();
        if(this.instance && !this.instance.instanceClosed) {
            this.instance.close();
        }
        this.instance = null;
        if(activeSession === this) activeSession = null;
        this.onClose?.();
    }
}

let actionsResizeObserver = null;

function syncLocalPlayButtonLabel() {
    if(!localPlayBtn) return;
    localPlayBtn.textContent = localPlayText('button');

    const actionsRow = localPlayBtn.parentElement;
    if(!actionsRow || localPlayBtn.offsetParent === null) return;

    const siblings = [...actionsRow.children].filter(el => el !== localPlayBtn && el.offsetParent !== null);
    if(siblings.length && siblings.every(el => Math.abs(el.offsetTop - localPlayBtn.offsetTop) > 4)) {
        localPlayBtn.textContent = localPlayText('name');
    }
}

function translateLocalPlay() {
    const dir = textDirection();
    if(localPlayBtn) {
        localPlayBtn.title = localPlayText('title');
        localPlayBtn.dir = dir;
        syncLocalPlayButtonLabel();
    }
    if(activeSession && !activeSession.closed) {
        activeSession.updateControlLabels();
    }
    for(const item of document.querySelectorAll(`.dropdown-item[data-domain="${CSS.escape(LOCAL_PLAY_DOMAIN)}"]`)) {
        const title = item.querySelector('.dropdown-item-title');
        if(title) {
            const idx = title.textContent.lastIndexOf(' (');
            const variant = idx >= 0 ? title.textContent.slice(0, idx) : title.textContent;
            title.textContent = `${variant} (${localPlayText('name')})`;
            title.dir = dir;
        }
    }
}

document.addEventListener('acas-translations-updated', translateLocalPlay);
translateLocalPlay();

export function initializeLocalPlay() {
    if(!localPlayBtn) return;
    screenBoardRunning = Boolean(screenBoardStatusElem && !screenBoardStatusElem.classList.contains('hidden'));
    translateLocalPlay();
    syncLocalPlayButton();
    if(!actionsResizeObserver && localPlayBtn.parentElement && typeof ResizeObserver !== 'undefined') {
        actionsResizeObserver = new ResizeObserver(() => syncLocalPlayButtonLabel());
        actionsResizeObserver.observe(localPlayBtn.parentElement);
    }
    document.fonts?.ready?.then(() => syncLocalPlayButtonLabel());
    learningModeInput?.addEventListener('change', syncLocalPlayButton);
    localPlayBtn.onclick = async () => {
        if(localPlayBtn.disabled || screenBoardRunning) return;
        if(learningModeInput?.checked) {
            highlightSettingElem(learningModeInput.closest('.custom-input') || learningModeInput);
            return;
        }
        localPlaySounds.unlock();
        if(activeSession && !activeSession.closed) {
            activeSession.instance?.instanceElem?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
        }
        localPlayBtn.disabled = true;
        const session = activeSession = new LocalPlaySession({
            humanColor: 'w',
            onClose: () => syncLocalPlayButton()
        });
        const ok = await session.start();
        if(!ok) syncLocalPlayButton();
    };
}
