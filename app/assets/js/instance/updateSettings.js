import { updatePipData, updatePipFeedback, pipSettingKeys } from '../gui/pip.js';
import { clearFeedback } from './renderFeedback.js';
import { isBuiltInFairyEngine, isFairyVariantSetting } from './fairyVariant.js';
import { suggestionMixKeys } from './suggestionMix.js';
import { isLc0Engine, isUpstreamLc0 } from './lc0Engines.js';
import { parsePersonalitySetting } from '../personality/profile.js';
import { futureMoveKeys } from './futureMoves.js';

export default async function updateSettings(updateObj) {
    const settingKey = updateObj?.data?.key,
          settingValue = updateObj?.data?.value;
    const profileName = updateObj.data.profile?.name || settingValue;
    const isDirectlyCausedByUser = updateObj.data.isDirectlyCausedByUser;
    const isDynamicUciSetting = settingKey.startsWith('DYNAMIC_');

    if(settingKey === 'concealAssistanceActive') return;

    if(futureMoveKeys.includes(settingKey)) {
        if(settingKey === 'showFutureMoves' && !settingValue) this.futureLine?.clear(profileName);
        await Promise.all(Object.keys(this.pV).map(profile => this.refreshHints(profile)));
        return;
    }

    if(settingKey === 'personality') {
        const revision = this.personalityUpdateRevision = (this.personalityUpdateRevision || 0) + 1;
        // A broken value in one profile must not block the others.
        const parse = (value, profile) => {
            try { return parsePersonalitySetting(value); }
            catch(error) { console.error(`Invalid personality for "${profile}":`, error); return null; }
        };
        const parsed = parse(settingValue, updateObj.data.profile?.name);
        const read = async profile => parse(await this.getConfigValue('personality', profile), profile);
        const updates = await Promise.all(Object.entries(this.pV).map(async ([profile, variables]) =>
            ({ profile, variables, personality: await read(profile) })));
        if(revision !== this.personalityUpdateRevision || this.instanceClosed) return;
        for(const { profile, variables, personality } of updates) {
            if(this.pV[profile] !== variables) continue;
            variables.personality = personality;
            this.setEngineMultiPV(variables.suggestionAmount ?? variables.multiPV, profile, true);
        }
        this.suggestionMix.selections.clear();
        await Promise.all(Object.keys(this.pV).map(profile => this.refreshHints(profile)));
        if(this.currentFen) this.calculateBestMoves(this.currentFen, { skipValidityChecks: true }).catch(console.error);
        return { appliedValue: parsed ? settingValue : '' };
    }

    if(suggestionMixKeys.includes(settingKey)) {
        await this.suggestionMix.configure();
        await Promise.all(Object.keys(this.pV).map(profile => this.refreshHints(profile)));
        if(this.suggestionMix.enabled) await this.suggestionMix.render(true);
        window.REFRESH_PIP_DISPLAY?.();
        return;
    }

    if(pipSettingKeys.includes(settingKey)) {
        if(this.pV[profileName]) this.pV[profileName][settingKey] = settingValue;
        return;
    }

    if(['learningPvAnimation', 'learningPvAnimationStopOnEnemyMove'].includes(settingKey)) {
        if(this.pV[profileName]) this.pV[profileName][settingKey] = Boolean(settingValue);
        updatePipFeedback(this);
        return;
    }

    if(settingKey === this.configKeys.learningMode || ['feedbackInPip', 'feedbackMoveCounts'].includes(settingKey)) {
        if(settingKey !== this.configKeys.learningMode) {
            if(this.pV[profileName]) this.pV[profileName][settingKey] = Boolean(settingValue);
            updatePipFeedback(this);
            return;
        }
        const variables = this.pV[profileName];

        if(variables) {
            variables.feedbackRequest = (variables.feedbackRequest || 0) + 1;
            delete variables.spokenAdvantage;
            delete variables.spokenEvaluationFen;
            clearFeedback.call(this, profileName);
        }

        await this.Interface.updateLearningBoard(profileName, Boolean(settingValue));

        this.MoveEval?.cancelStaleRequests();

        if(this.currentFen && variables) {
            this.engineStopCalculating(profileName, 'Learning mode changed');
            this.calculateBestMoves(this.currentFen, { specificProfileName: profileName, skipValidityChecks: true }).catch(console.error);
            if(!this.isLearningProfile(profileName)) this.renderFeedback(this.gameStateHistory.at(-1), profileName).catch(console.error);
        }
        return;
    }

    const profiles = (await GET_PROFILES(this.instanceID)).filter(Boolean);
    const profilesWithDisabledEngine = profiles.filter(p => p.config.engineEnabled === false);
    const nonexistingProfilesWithEngine = Object.keys(this.pV).filter(profileName => !profiles.find(p => p.name === profileName));
    const isEngineEnabled = await this.getConfigValue(this.configKeys.engineEnabled, profileName);
    
    if(isEngineEnabled === false) {
        this.killEngine(profileName);
        return false;
    }

    // Handle profiles which engine is disabled
    for(const profileObj of profilesWithDisabledEngine) {
        const disabledProfileName = profileObj.name;

        if(!this.pV[disabledProfileName]) continue;

        this.killEngine(disabledProfileName);

        // Only stop here if the changed profile is the one being disabled; killing
        // an unrelated profile's engine must not abort this profile's update.
        if(disabledProfileName === profileName) return false;
    }

    // Handle profiles which do not exist anymore
    for(const deadProfileName of nonexistingProfilesWithEngine) {
        this.killEngine(deadProfileName);

        if(deadProfileName === profileName) return false;
    }

    const chessVariant = FORMAT_VARIANT(await this.getConfigValue(this.configKeys.chessVariant, profileName));
    const useChess960 = await this.getConfigValue(this.configKeys.useChess960, profileName);

    const findSetting = key => settingKey === key;
    const didUpdateVariant = findSetting(this.configKeys.chessVariant);
    const didUpdateElo = [this.configKeys.engineElo, this.configKeys.engineEnemyElo]
        .find(key => findSetting(key));
    const didUpdateLc0Weight = findSetting(this.configKeys.lc0Weight);
    const didUpdateModernLc0Weight = findSetting(this.configKeys.modernLc0Weight);
    const didUpdateChessFont = findSetting(this.configKeys.chessFont);
    const didUpdateMultiPV = findSetting(this.configKeys.moveSuggestionAmount)
        || findSetting(this.configKeys.onlyShowWarningMoves);
    const didUpdate960Mode = findSetting(this.configKeys.useChess960);
    const didUpdateChessEngine = findSetting(this.configKeys.chessEngine);
    const didUpdateEngineEnabled = findSetting(this.configKeys.engineEnabled);
    const didUpdateChessEngineProfile = findSetting(this.configKeys.chessEngineProfile);
    const didUpdateAdvancedElo = findSetting(this.configKeys.enableAdvancedElo);
    const didUpdateAdvancedEloDepth = findSetting(this.configKeys.advancedEloDepth);
    const didUpdateSearchNodes = findSetting(this.configKeys.engineNodes);
    const profileVariables = this.pV[profileName];
    if(settingKey === this.configKeys.onlyShowTopMoves && profileVariables) {
        await this.refreshHints(profileName);
        return { appliedValue: settingValue };
    }
    const managesFairyVariant = profileVariables?.usingAdvancedMode && isBuiltInFairyEngine(profileVariables);
    const didUpdateFairyVariant = managesFairyVariant
        && (didUpdateVariant || didUpdate960Mode || isFairyVariantSetting(settingKey));

    if(didUpdateFairyVariant) {
        const snapshot = this.applyingSettings?.get(profileName) ?? updateObj.data.profile?.config;

        await this.createAndLoadSpecificEngine(profileName, snapshot);

        return;
    }

    const refreshFeedback = () => {
        const latestState = this.gameStateHistory?.[this.gameStateHistory.length - 1];
        if(latestState?.fen?.full === this.currentFen && this.feedbackPositionFen === this.currentFen) {
            // Do not hold the dynamic-settings queue open while Stockfish thinks.
            this.renderFeedback(latestState, profileName).catch(error => console.warn('[Feedback] Settings refresh failed:', error));
        }
    };
    const feedbackKeys = [this.configKeys.enableMoveRatings, this.configKeys.enableEnemyFeedback,
        this.configKeys.feedbackEngineDepth, this.configKeys.feedbackOnExternalSite, this.configKeys.reverseSide,
        this.configKeys.chessVariant, this.configKeys.useChess960, this.configKeys.feedbackEmojis,
        this.configKeys.feedbackEloEstimate];
    if(feedbackKeys.includes(settingKey) && this.pV[profileName]) {
        const variables = this.pV[profileName];
        if(['enableMoveRatings', 'enableEnemyFeedback', 'feedbackEloEstimate'].includes(settingKey)) variables[settingKey] = Boolean(settingValue);

        // Invalidate callbacks immediately, even when the board hasn't moved.
        this.pV[profileName].feedbackRequest = (this.pV[profileName].feedbackRequest || 0) + 1;
        this.MoveEval?.cancelStaleRequests();
        const keepMessage = (this.isLearningProfile(profileName) || variables.enableMoveRatings ||         variables.enableEnemyFeedback || variables.feedbackEloEstimate)
            && ![this.configKeys.reverseSide, this.configKeys.chessVariant, this.configKeys.useChess960].includes(settingKey);
        clearFeedback.call(this, profileName, true, Boolean(keepMessage));
        updatePipFeedback(this);
        if(settingKey === this.configKeys.reverseSide && this.learningMode)
            await this.Interface.updateLearningBoard(profileName);
        else if(!didUpdateVariant && !didUpdate960Mode) refreshFeedback();
    }

    if(settingKey === this.configKeys.enableEveryPieceEvals && this.pV[profileName]) {
        this.pV[profileName].pieceEvalRequest = (this.pV[profileName].pieceEvalRequest || 0) + 1;
        this.BoardPiecesEval?.cancelStaleRequests();
    }
    if((settingKey.startsWith('render') || settingKey === this.configKeys.enableEveryPieceEvals) && this.pV[profileName]) {
        // Piece contributions can take time; do not block the settings queue.
        if(this.currentFen) this.renderMetric(this.learningMode ? this.displayFen : this.currentFen, profileName).catch(console.error);
        return;
    }
    if(settingKey === this.configKeys.ttsAnnounceEvaluation && this.pV[profileName]) {
        delete this.pV[profileName].spokenAdvantage;
        delete this.pV[profileName].spokenEvaluationFen;
    }

    if(didUpdateVariant || didUpdate960Mode) {
        // Both of these reach into this.pV[profileName]. A profile whose engine is off was
        // never loaded so it has no entry, and the disabled-profile loop above only bails
        // out when one exists.
        if(this.pV[profileName]) {
            const variables = this.pV[profileName];
            this.set960Mode(useChess960, profileName, Boolean(updateObj.data.isDynamicChange));
            await this.engineStartNewGame(didUpdateVariant ? chessVariant : this.pV[profileName].chessVariant,
                profileName, Boolean(updateObj.data.isDynamicChange));
            if(this.pV[profileName] !== variables || this.instanceClosed) return false;
            refreshFeedback();
            if(this.currentFen) this.renderMetric(this.currentFen, profileName).catch(console.error);
            return { appliedValue: didUpdateVariant ? this.pV[profileName].chessVariant : this.pV[profileName].useChess960 };
        }

        return false;
    }

    if(didUpdateChessEngineProfile) {
        this.freezeEngineKilling[profileName] = true;

        setTimeout(() => {
            this.freezeEngineKilling[profileName] = false;
        }, 1500);
    }

    if(isDynamicUciSetting && (isDirectlyCausedByUser || updateObj.data.isDynamicChange)) {
        const applied = await this.applyDynamicOption(
            settingKey,
            settingValue,
            profileName,
            true
        );
        const values = this.pV[profileName]?.appliedSettings;
        return applied === false ? false : { appliedValue: values && Object.hasOwn(values, settingKey) ? values[settingKey] : settingValue };
    }

    if(didUpdateAdvancedElo) {
        // createAndLoadSpecificEngine builds the pV entry itself, so only the status
        // update needs an existing one
        if(this.pV[profileName]) this.updateAdvancedModeStatus(profileName, settingValue);

        await this.createAndLoadSpecificEngine(profileName);
    }

    if((didUpdateChessEngine || (didUpdateEngineEnabled && isEngineEnabled))
        && (isDirectlyCausedByUser || updateObj.data.isDynamicChange)) {
        if(didUpdateChessEngine) 
            console.log('Kill and load engine', profileName, 'since the engine type was changed');
        else if(didUpdateEngineEnabled)
            console.log('(Attempt to kill) and then load engine', profileName, 'since the engine was enabled');

        await this.createAndLoadSpecificEngine(profileName);

        return;
    }

    if(didUpdateChessFont)
        this.setChessFont(await this.getConfigValue(this.configKeys.chessFont));

    if(didUpdateElo) {
        if(!this.pV[profileName] || this.pV[profileName].usingAdvancedMode) return false;
        const result = await this.setEngineElo(await this.getConfigValue(this.configKeys.engineElo, profileName), isDirectlyCausedByUser, profileName);
        if(result === false) return false;
        const applied = this.pV[profileName]?.appliedSettings;
        if(settingKey === this.configKeys.engineEnemyElo && applied && !Object.hasOwn(applied, settingKey)) return false;
        return { appliedValue: applied && Object.hasOwn(applied, settingKey) ? applied[settingKey]
            : settingKey === this.configKeys.engineElo && result ? result.appliedValue : settingValue };
    }

    if(didUpdateAdvancedEloDepth && this.pV[profileName]) {
        if(!this.pV[profileName].usingAdvancedMode) return false;
        this.pV[profileName].searchDepth = await this.getConfigValue(this.configKeys.advancedEloDepth, profileName);
        return { appliedValue: this.pV[profileName].searchDepth };
    }

    if([this.configKeys.advancedSearchMode, this.configKeys.advancedSearchMovetime].includes(settingKey)) {
        const variables = this.pV[profileName];
        if(!variables?.usingAdvancedMode) return false;
        if(isDirectlyCausedByUser && this.currentFen && variables.engineSettingsReady) {
            this.engineStopCalculating(profileName, 'Search settings changed');
            this.calculateBestMoves(this.currentFen, { specificProfileName: profileName, skipValidityChecks: true }).catch(console.error);
        }
        return { appliedValue: settingValue };
    }

    if(didUpdateSearchNodes) {
        if(this.pV[profileName]) this.pV[profileName].engineNodes = this.pV[profileName].usingAdvancedMode || isLc0Engine(await this.getEngineName(profileName))
            ? await this.getConfigValue(this.configKeys.engineNodes, profileName) : 0;

        updatePipData({ 'goalDepth': null }, this, profileName);
        return this.pV[profileName] ? { appliedValue: this.pV[profileName].engineNodes } : false;
    }

    if(didUpdateModernLc0Weight) {
        if(!this.pV[profileName] || !isUpstreamLc0(await this.getEngineName(profileName))) return false;
        const snapshot = this.applyingSettings?.get(profileName) ?? updateObj.data.profile?.config;
        await this.createAndLoadSpecificEngine(profileName, snapshot);
        return { appliedValue: this.pV[profileName]?.modernLc0Weight };
    }

    if(findSetting(this.configKeys.maia3Model) || findSetting(this.configKeys.maia3Provider)) {
        if(!this.pV[profileName] || await this.getEngineName(profileName) !== 'maia3') return false;
        const snapshot = this.applyingSettings?.get(profileName) ?? updateObj.data.profile?.config;
        await this.createAndLoadSpecificEngine(profileName, snapshot);
        return { appliedValue: this.pV[profileName]?.[settingKey] };
    }

    if(didUpdateLc0Weight) {
        if(!this.pV[profileName]) return false;
        const engine = await this.getEngineName(profileName);
        if(engine !== 'lc0') return false;
        await this.setEngineWeight(await this.getConfigValue(this.configKeys.lc0Weight, profileName), profileName);
        return { appliedValue: this.pV[profileName].lc0WeightName };
    }

    if(didUpdateMultiPV && this.pV[profileName]) {
        const amount = await this.getConfigValue(this.configKeys.moveSuggestionAmount, profileName);
        this.pV[profileName].onlyShowWarningMoves = Boolean(await this.getConfigValue(this.configKeys.onlyShowWarningMoves, profileName));
        this.setEngineMultiPV(amount, profileName, updateObj.data.isDynamicChange);
        return { appliedValue: this.pV[profileName].suggestionAmount ?? amount };
    }

    if(settingKey === this.configKeys.openingBookName) {
        await this.loadOpeningBook();
        await Promise.all(Object.keys(this.pV).map(profile =>
            this.getAndDisplayBookMoves(this.currentFen, profile)));
    }
}