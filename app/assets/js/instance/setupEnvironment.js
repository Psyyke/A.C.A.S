import { acasInstanceContainer, settingsContainerElem } from '../gui/elementDeclarations.js';
import { incrementUserUsageStat, recordUniquePosition } from '../gui/stats.js';
import { screenBoardText } from '../screenBoard/translations.js';
import { LOCAL_PLAY_DOMAIN, localPlayText } from '../gui/localPlayTranslations.js';
import { syncFeedbackContainerState } from './renderFeedback.js';

export default async function setupEnvironment(startpos, dimensions, selectedProfile = null) {
    const profileVariables = selectedProfile ? this.pV[selectedProfile] : null;
    const selectedVariant = FORMAT_VARIANT(profileVariables?.chessVariant);
    const isCurrentSetup = () => !this.instanceClosed
        && (!selectedProfile || this.pV[selectedProfile] === profileVariables);
    const fen = this.boardState.fen || startpos;

    if(!isCurrentSetup()) return;

    // Size the board being displayed, not an unrelated engine's chess start position.
    dimensions = GET_BOARD_DIMENSIONS_FROM_FEN(fen);
    const hasVariantChanged = selectedVariant && selectedVariant !== this.activeVariant;
    const haveDimensionsChanged = this.boardDimensions?.width !== dimensions[0]
        || this.boardDimensions?.height !== dimensions[1];
    const shouldRefreshBoard = hasVariantChanged || haveDimensionsChanged;

    if(this.environmentSetupPending) return;
    if(this.environmentSetupRun && !shouldRefreshBoard) return;

    this.environmentSetupRun = true;
    this.environmentSetupPending = true;

    try {
        let variant = 'chess';
        let warnedAboutOnlyOwnTurn = false;

        for(const profileName of Object.keys(this.pV)) {
            const profileVariant = FORMAT_VARIANT(this.pV[profileName].chessVariant);

            if(profileVariant !== 'chess')
                variant = profileVariant;

            const onlyCalculateOwnTurn = await this.getConfigValue(this.configKeys.onlyCalculateOwnTurn, profileName);

            if(!warnedAboutOnlyOwnTurn && variant !== 'chess' && onlyCalculateOwnTurn) {
                const msg = TRANS_OBJ?.ownTurnMightNotWorkVariants ?? "'Only Own Turn' setting might not work for variants!"
                toast.warning(`${msg} (todo)`, 5000);

                warnedAboutOnlyOwnTurn = true;
            }
        }

        if(selectedVariant) variant = selectedVariant;

        let variantText = variant;
        let chessFont = RESOLVE_CHESS_FONT(await this.getConfigValue(this.configKeys.chessFont));

        const isConcealAssistanceActive = await GET_GM_CFG_VALUE(CONCEAL_ASSISTANCE_ACTIVE_KEY);
        const formattedChessVariant = FORMAT_VARIANT(variant);
        const fairyPiecesOnBoard = ![
            // Chess variants which don't have special pieces
            "chess", "crazyhouse", "chess960", 
            "kingofthehill", "threecheck", "3check", 
            "antichess", "atomic", "horde", 
            "racingkings", "bughouse", "doublechess",
            "loserschess", "capablanca", "shatranj", 
            "kingscourt", "reversechess", "crazychess", 
            "normal", "fischerandom", "losers", 
            "shako", "knightmate", "perfect"
        ].includes(formattedChessVariant);

        if(chessFont === 'staunty' && fairyPiecesOnBoard)
            chessFont = 'merida';

        this.variantStartPosFen = startpos;

        if(!isCurrentSetup()) return;

        let orientation = await this.getPlayerColor();
        const boardOrientation = this.boardState.boardOrientation;
        if(boardOrientation === 'w' || boardOrientation === 'b') orientation = boardOrientation;

        if(!isCurrentSetup()) return;

        if(this.boardState.fen && this.boardState.fen !== fen) {
            this.environmentSetupRun = false;
            return;
        }

        const boardDimensions = { 'width': dimensions[0], 'height': dimensions[1] };

        // Keep the instance in sync, it still held the 8x8 default otherwise
        this.boardDimensions = boardDimensions;

        const escapedInstanceID = CSS.escape(String(this.instanceID));
        const instanceIdQuery = `[data-instance-id="${escapedInstanceID}"]`;

        this.currentFen = fen;
        if(this.boardState.fen) recordUniquePosition(this.boardState.fen);

        const boardPieceDimensions = GET_PIECE_STYLE_DIMENSIONS(boardDimensions);
        const backgroundSize = GET_BACKGROUND_STYLE_DIMENSION(boardDimensions);
        const backgroundHeight = backgroundSize * boardDimensions.width / boardDimensions.height;

        const oldInstanceElem = this.instanceElem ? this.instanceElem : null;
        this.futureLine?.clear();

        const instanceWidth = `${Number(localStorage.getItem(INSTANCE_SIZE_KEY)) * Number(localStorage.getItem(BOARD_SIZE_MODIFIER_KEY))}px`;
    
        // Do not interpolate external data into HTML, including inside a style element.
        const acasInstanceElem = document.createElement('div');
            acasInstanceElem.classList.add('acas-instance');
            acasInstanceElem.dataset.instanceId = this.instanceID;
            acasInstanceElem.innerHTML = `
            <div class="highlight-indicator hidden"></div>
            <div class="connection-warning hidden">
                <div class="connection-warning-title">${TRANS_OBJ?.losingConnection ?? 'Losing connection'}</div>
                <div class="connection-warning-subtitle">${TRANS_OBJ?.revisitReconnect ?? 'Revisit the page to reconnect'} 👀</div>
            </div>
            <div class="instance-header">
                <style class="instance-styling"></style>
                <div class="instance-basic-info">
                    <div class="instance-basic-info-title">
                        <div class="instance-variant" title="${TRANS_OBJ?.instanceVariant ?? 'Instance Chess Variant'}"></div>
                        <div class="instance-additional-info"></div>
                    </div>
                    <div class="instance-domain" title="${TRANS_OBJ?.instanceDomain ?? 'Instance Domain'}"></div>
                    <div class="instance-buttons">
                        <div class="instance-fen-btn acas-fancy-button">${TRANS_OBJ?.showFenBtn ?? 'Show FEN'}</div>
                        <div class="instance-pgn-btn acas-fancy-button">${(TRANS_OBJ?.showFenBtn?.replace('FEN', 'PGN')) ?? 'Show PGN'}</div>
                    </div>
                    <div class="instance-information">
                        <div class="instance-fen hidden" title="${TRANS_OBJ?.instanceFen ?? 'Instance Fen'}"></div>
                        <div class="instance-pgn hidden" title="${TRANS_OBJ?.instancePgn ?? 'Instance PGN'}">1. (...)</div>
                    </div>
                </div>
                <div class="instance-misc">
                    <div class="instance-settings-btn ${IS_INSTANCE_SETTING_BTN_DISABLED ? 'disabled' : ''} acas-fancy-button" title="${TRANS_OBJ?.openInstanceSettingsBtn ?? 'Open Instance Settings'}"><img class="app-emoji-icon" src="assets/images/icons/gear.svg" alt="" aria-hidden="true"></div>
                    <div class="instance-info-text"></div>
                </div>
            </div>
            <div class="chessboard-components ${isConcealAssistanceActive ? 'assistance-concealment-active' : ''}">
                <div class="eval-bar">
                    <div class="eval-fill"></div>
                </div>
                <div class="chessground-x"></div>
            </div>
            <div class="instance-opening-container"><span data-empty-text="${TRANS_OBJ?.noOpeningDetected ?? 'No opening detected'}"></span></div>
            <div class="instance-feedback-container ${isConcealAssistanceActive ? 'assistance-concealment-active' : ''}"></div>
            <div><div class="pseudoground-x"></div></div>
            `;

        acasInstanceElem.querySelector('.instance-styling').textContent = `
            ${instanceIdQuery} .cg-wrap piece {
                width: ${boardPieceDimensions.width}%;
                height: ${boardPieceDimensions.height}%;
            }
            ${instanceIdQuery} cg-board square {
                width: ${boardPieceDimensions.width}%;
                height: ${boardPieceDimensions.height}%;
            }
            ${instanceIdQuery} cg-board {
                background-size: ${backgroundSize}% ${backgroundHeight}%;
            }
        `;
        acasInstanceElem.style.width = instanceWidth;

        const instanceChessVariantElem = acasInstanceElem.querySelector('.instance-variant');
        const instanceDomainElem = acasInstanceElem.querySelector('.instance-domain');
        const instanceFenElem = acasInstanceElem.querySelector('.instance-fen');
        const instancePgnElem = acasInstanceElem.querySelector('.instance-pgn');
        const instanceButtonsElem = acasInstanceElem.querySelector('.instance-buttons');
        const showFenBtn = acasInstanceElem.querySelector('.instance-fen-btn');
        const showPgnBtn = acasInstanceElem.querySelector('.instance-pgn-btn');
        const chessboardComponentsElem = acasInstanceElem.querySelector('.chessboard-components');

        const updateButtonsScrollState = () => {
            if(!instanceButtonsElem) return;
            const maxScroll = Math.max(0, instanceButtonsElem.scrollWidth - instanceButtonsElem.clientWidth);
            const hasOverflow = maxScroll > 1;
            const isRtl = getComputedStyle(instanceButtonsElem).direction === 'rtl';
            const pos = isRtl ? Math.abs(instanceButtonsElem.scrollLeft) : instanceButtonsElem.scrollLeft;
            const atStart = pos <= 1;
            const atEnd = pos >= maxScroll - 1;
            instanceButtonsElem.classList.toggle('has-scroll-left', hasOverflow && (isRtl ? !atEnd : !atStart));
            instanceButtonsElem.classList.toggle('has-scroll-right', hasOverflow && (isRtl ? !atStart : !atEnd));
        };
        instanceButtonsElem?.addEventListener('scroll', updateButtonsScrollState, { passive: true });
        instanceButtonsElem?.addEventListener('wheel', (event) => {
            const maxScroll = instanceButtonsElem.scrollWidth - instanceButtonsElem.clientWidth;
            if(maxScroll <= 1 || !event.deltaY || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
            const delta = event.deltaMode === 1
                ? event.deltaY * 16
                : event.deltaMode === 2
                    ? event.deltaY * instanceButtonsElem.clientWidth
                    : event.deltaY;
            const isRtl = getComputedStyle(instanceButtonsElem).direction === 'rtl';
            event.preventDefault();
            instanceButtonsElem.scrollLeft += isRtl ? -delta : delta;
            updateButtonsScrollState();
        }, { passive: false });

        showFenBtn.onclick = function() {
            instanceFenElem.classList.toggle('hidden');

            const didHide = [...instanceFenElem.classList].includes('hidden');

            if(didHide) {
                showFenBtn.innerText = TRANS_OBJ?.showFenBtn ?? 'Show FEN';
            } else {
                showFenBtn.innerText = TRANS_OBJ?.hideFenBtn ?? 'Hide FEN';
            }
            updateButtonsScrollState();
        }

        showPgnBtn.onclick = () => {
            instancePgnElem.classList.toggle('hidden');

            const didHide = [...instancePgnElem.classList].includes('hidden');

            if(didHide) {
                showPgnBtn.innerText = TRANS_OBJ?.showFenBtn?.replace('FEN', 'PGN') ?? 'Show PGN';
            } else {
                showPgnBtn.innerText = TRANS_OBJ?.hideFenBtn?.replace('FEN', 'PGN') ?? 'Hide PGN';
                this.Interface.updatePgn().catch(error => console.warn('[PGN] Could not update game record:', error));
            }
            updateButtonsScrollState();
        }

        this.activeVariant = FORMAT_VARIANT(variantText);
        instanceChessVariantElem.innerText = variantText;
        const displayDomain = this.domain === 'Screenshare' ? screenBoardText('name')
            : this.domain === LOCAL_PLAY_DOMAIN ? localPlayText('name') : this.domain;
        instanceDomainElem.innerText = displayDomain;
        if(this.domain === 'Screenshare' || this.domain === LOCAL_PLAY_DOMAIN) instanceDomainElem.dir = typeof FULL_TRANS_OBJ === 'undefined' ? 'auto' : FULL_TRANS_OBJ?.textDirection ?? 'auto';
        instanceFenElem.innerText = fen;

        this.instanceElem = acasInstanceElem;
        syncFeedbackContainerState(this);

        const settingsBtnElem = this.instanceElem.querySelector('.instance-settings-btn');

        settingsBtnElem.onclick = () => {
            document.querySelector(`.dropdown-item[data-instance-id="${escapedInstanceID}"]`)?.click();
            
            const highlightIndicator = settingsContainerElem.querySelector('.highlight-indicator');

            highlightIndicator.classList.remove('hidden');

            setTimeout(() => highlightIndicator.classList.add('hidden'), 500);
        };

        const chessgroundElem = this.instanceElem.querySelector('.chessground-x');

        this.boardResizeObserver?.disconnect();
        this.chessground?.destroy?.();

        chessboardComponentsElem.classList.add(chessFont);
        
        // Kept on the instance so close() can disconnect it. Without a reference the
        // observer stayed alive with an active observation and pinned the detached board.
        this.boardResizeObserver = new ResizeObserver(entries => {
            for(const entry of entries) {
                if(entry.target === chessgroundElem) {
                    const width = entry.target.getBoundingClientRect().width;
                    chessgroundElem.style.height = `${GET_BOARD_HEIGHT_FROM_WIDTH(width, boardDimensions)}px`;
                } else if(entry.target === instanceButtonsElem) {
                    updateButtonsScrollState();
                }
            }
        });

        this.boardResizeObserver.observe(chessgroundElem);
        if(instanceButtonsElem) this.boardResizeObserver.observe(instanceButtonsElem);

        this.chessground = window.ChessgroundX(chessgroundElem, {
            disableContextMenu: true,
            selectable: { enabled: false },
            draggable: { enabled: false },
            movable: { free: false, color: undefined },
            premovable: { enabled: false },
            drawable: {
                enabled: true,
                eraseOnClick: true,
                paintAreas: this.domain !== LOCAL_PLAY_DOMAIN,
                repeatBrush: 'danger',
                brushes: {
                    green: { key: 'acas-theme', color: 'var(--acas-drawing-color, #7daeb9)', opacity: 1, lineWidth: 9 },
                    danger: { key: 'acas-danger', color: '#e64b4b', opacity: 1, lineWidth: 9 }
                }
            },
            animation: { enabled: false },
            dimensions: boardDimensions, 
            orientation,
            fen, 
            variant
        });

        chessgroundElem.addEventListener("touchmove", () => {}, { passive: true });
        chessboardComponentsElem.addEventListener('contextmenu', e => e.preventDefault());

        const originalCgSet = this.chessground.set;
        this.chessground.set = (...args) => {
            const allChessgroundElems = [...document.querySelectorAll('.chessground-x')];

            allChessgroundElems.forEach(x => x.dataset.isLatestUpdated = false);
            chessgroundElem.dataset.isLatestUpdated = true;

            return originalCgSet.apply(this.chessground, args);
        };

        if(this.BoardDrawer) {
            this?.BoardDrawer?.terminate();
        }

        this.BoardDrawer = new UniversalBoardDrawer(chessgroundElem, {
            'boardDimensions': [boardDimensions.width, boardDimensions.height],
            'zIndex': 500,
            'prepend': true,
            'debugMode': false,
            'parentElem': document.querySelector('#board-drawings'),
            orientation
        });

        this.BoardDrawer.boardContainerElem.dataset.instanceId = this.instanceID;

        this.Interface.updateBoardOrientation(orientation);
        
        if(oldInstanceElem) {
            const instanceItem = document.querySelector(`.dropdown-item[data-instance-id="${escapedInstanceID}"]`);
            const itemTitle = instanceItem?.querySelector('.dropdown-item-title');
            const highlight = this.instanceElem.querySelector('.highlight-indicator');

            this.Interface.removeMarkings(null, 'Board variant changed');
            this.Interface.removeBookMarkings();

            acasInstanceContainer.replaceChild(this.instanceElem, oldInstanceElem);

            if(itemTitle) {
                itemTitle.textContent = `${variant} (${displayDomain})`;
                if(this.domain === 'Screenshare' || this.domain === LOCAL_PLAY_DOMAIN) itemTitle.dir = instanceDomainElem.dir;
            }

            if(instanceItem) {
                instanceItem.ontouchstart = () => highlight.classList.remove('hidden');
                instanceItem.ontouchend = () => highlight.classList.add('hidden');
                instanceItem.onmouseenter = () => highlight.classList.remove('hidden');
                instanceItem.onmouseleave = () => highlight.classList.add('hidden');
            }

            if(this.debugLogsEnabled) console.log(`Engine and GUI for variant "${variant}" updated!`);
        } else {
            acasInstanceContainer.prepend(this.instanceElem);

            if(this.debugLogsEnabled) console.log(`Engine and GUI for variant "${variant}" loaded!`);

            this.onLoadCallbackFunction({ 
                'domain': this.domain, 
                'id': this.instanceID,
                'variant': variant,
                'engine': this.engines,
                'chessground': this.chessground,
                'element': this.instanceElem,
                'dimensions': boardDimensions
            });
        }

        this.fairyPiecesOnBoard = fairyPiecesOnBoard;
        // Re-read so a font saved while the board was being built still wins.
        this.setChessFont(await this.getConfigValue(this.configKeys.chessFont));
        this.instanceReady = true;
        if(this.currentFen) {
            this.BoardDrawer?.updateDimensions?.();
            this.renderMetric(this.currentFen).catch(console.error);
        }

        if(fen.includes('8/8/8/8/8/8/8/8') && this.domain === 'chess.com') {
            const msg = TRANS_OBJ?.emptyBoardChesscomWarning ?? 'Oh, the board seems to be empty. This is most likely caused by the site displaying the board as an image which A.C.A.S cannot parse.\n\nPlease disable "Piece Animations: Arcade" on Chess.com settings! (Set to "None")';
            toast.error(msg);
        }

        this.startInterfacePolling();

        if(!oldInstanceElem) incrementUserUsageStat('createdInstances');

        APPLY_ASSISTANCE_CONCEALMENT(CONCEAL_ASSISTANCE_ACTIVE ?? isConcealAssistanceActive);
        SYNC_ASSISTANCE_CONCEALMENT().catch(console.error);
    } catch(e) { 
        console.error(e);
        this.environmentSetupRun = false;

        if(selectedProfile) throw e;
    } finally {
        this.environmentSetupPending = false;
    }

    if(isCurrentSetup() && this.instanceReady) await this.processEarlyPackets();
}