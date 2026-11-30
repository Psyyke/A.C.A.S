import { readGames, gamePlayers, guessPlayer } from './book.js';
import { maxPersonalityPgnBytes } from './personalityGames.js?v=personality-no-wrapped';
import { gameYears, periodGames } from './personalityGamePeriods.js';
import { settingHelp, fieldHelp } from './help.js';

const $ = id => document.getElementById(id);

export function estimateStageSeconds(completed, total, elapsedMs) {
    if(!Number.isFinite(completed) || !Number.isFinite(total) || !Number.isFinite(elapsedMs)
        || completed < 2 || total < completed || elapsedMs < 500) return null;
    return Math.ceil(elapsedMs / completed * (total - completed) / 1000);
}

export function initializeAutofit({ applyProfile, setBusy, isBusy, getTolerance, prepareCompletionAudio, playCompletionSound }) {
    const maxLoss = $('autofit-max-loss');
    let maxLossEdited = false;
    const syncTolerance = (reset = false) => {
        if(reset) maxLossEdited = false;
        if(!maxLossEdited) maxLoss.value = Math.round(getTolerance());
    };
    syncTolerance();
    fieldHelp(maxLoss, "The largest Max loss Auto-fit can try, in centipawns. It may choose a lower value. Applying the result replaces the personality's Max loss.",
        { aboveElement:$('autofit-panel') });
    settingHelp($('autofit-maia-heading'), $('autofit-compare-maia'),
        'Compares Maia 3 with Stockfish. Fusion is also compared with Fit depth. The best validation match is recommended. Use that engine to reproduce the fit. Loads a 44 MiB model and uses GPU when available.',
        undefined, { aboveElement:$('autofit-panel') });
    let games = [], text = '', worker = null, result = null, reading = false, revision = 0;
    let etaTimer = null;
    const clearEta = () => { clearInterval(etaTimer); etaTimer = null; $('autofit-eta').hidden = true; };
    const status = message => {
        const node = $('autofit-status');
        node.removeAttribute('title');
        node.textContent = message === '' ? (games.length ? 'Ready to learn.' : 'Waiting for games.') : message;
    };
    function progressStatus(message) {
        const stage = message.stage || 'Working';
        const compact = stage.replace(/^Comparing depth /, 'Depth ')
            .replace(/^Comparing Maia 3 Elo /, 'Maia Elo ')
            .replace(/^Comparing Maia 3$/, 'Maia 3')
            .replace(/^Preparing Fusion policies$/, 'Fusion policy')
            .replace(/^Comparing Fusion settings$/, 'Fusion settings')
            .replace(/^Estimating style$/, 'Fitting style');
        const short = compact.replace(/^Analyzing moves$/, 'Analyzing')
            .replace(/^Learning context$/, 'Context')
            .replace(/^Fusion settings$/, 'Fusion')
            .replace(/^Fusion policy$/, 'Fusion')
            .replace(/^Maia 3 /, 'Maia ');
        const node = $('autofit-status');
        if(!node.querySelector('.autofit-progress-full')) {
            const full = document.createElement('span'), small = document.createElement('span'), accessible = document.createElement('span');
            full.className = 'autofit-progress-full'; small.className = 'autofit-progress-short';
            accessible.className = 'autofit-progress-accessible';
            full.setAttribute('aria-hidden', 'true'); small.setAttribute('aria-hidden', 'true');
            node.replaceChildren(full, small, accessible);
        }
        node.title = `${stage} (${message.completed}/${message.total})`;
        node.querySelector('.autofit-progress-accessible').textContent = node.title;
        node.querySelector('.autofit-progress-full').textContent = `${compact} (${message.completed}/${message.total})`;
        const progress = message.total > 0 ? `${Math.floor(message.completed / message.total * 100)}%`
            : `${message.completed}/${message.total}`;
        node.querySelector('.autofit-progress-short').textContent = `${short} ${progress}`;
    }
    const error = message => { $('autofit-error').textContent = message; $('autofit-error').hidden = !message; };
    function updateActions() {
        const running = Boolean(worker), ready = Boolean(result);
        const active = document.activeElement;
        $('autofit-learn').hidden = running || ready;
        $('autofit-stop').hidden = !running;
        $('autofit-apply').hidden = !ready || running;
        $('autofit-clear').hidden = !ready || running;
        $('autofit-games-help').hidden = games.length > 0;
        $('autofit-panel').classList.toggle('is-fitting', running || ready);
        if(active?.hidden && active.closest('.autofit-actions'))
            $(running ? 'autofit-stop' : ready ? 'autofit-apply' : 'autofit-learn').focus({ preventScroll:true });
    }
    function invalidate() {
        if(result) status('');
        result = null;
        $('autofit-results').hidden = true;
        updateActions();
    }
    function showReport(report) {
        // When Maia 3 plus the PBIN wins validation, show the numbers for that pairing.
        const fusion = report.fusionComparison?.preferred ? report.fusionComparison : null;
        const blend = !fusion && report.policyBlend?.preferred ? report.policyBlend : null;
        const pairing = fusion || blend;
        const phases = pairing ? pairing.phases : report.phases;
        status('Fit complete.');
        const results = $('autofit-phase-results');
        results.replaceChildren();
        if(!phases) {
            const note = document.createElement('p');
            note.textContent = `${(report.match * 100).toFixed(1)}% match (${report.heldout.toLocaleString('en-US')} held-out moves).`;
            results.append(note);
        }
        for(const [phase, values] of Object.entries(phases || {})) {
            const row = document.createElement('div');
            for(const text of [phase === 'middlegame' ? 'Middlegame' : phase === 'opening' ? 'Opening' : 'Endgame',
                values.match === null ? 'No moves' : `${(values.match * 100).toFixed(1)}% (${values.moves.toLocaleString('en-US')} moves)`]) {
                const cell = document.createElement('span');
                cell.textContent = text; row.append(cell);
            }
            results.append(row);
        }
        const recommendation = report.recommendation;
        const limits = recommendation?.settings.limits;
        const search = limits?.nodes ? `${limits.nodes.toLocaleString('en-US')} nodes`
            : limits?.movetimeMs ? `${limits.movetimeMs} ms per position` : `depth ${recommendation?.settings.depth}`;
        $('autofit-recommendation').textContent = fusion
            ? `Fusion at depth ${recommendation.settings.depth}, 16 candidates, ${fusion.settings.Personality}. Both Elo values ${fusion.settings.UCI_Elo}, Stockfish Weight ${fusion.settings['Stockfish Weight']}, Score Window ${fusion.settings['Score Window']}, Max Centipawn Loss ${fusion.settings['Max Centipawn Loss']}. Set Personal Variation and Randomness to 0. Full options are saved in the PBIN report.`
            : blend
            ? `Maia 3 at Elo ${blend.elo}, ${recommendation.settings.candidates} candidates. Set own and opponent Elo to ${blend.elo} so the PBIN can read Maia's move odds. Maia has no searched per-move cp scores, so its loss cap is not a Stockfish safety guarantee.`
            : recommendation
            ? `${recommendation.engine}, ${search}, ${recommendation.settings.candidates} candidates. Loss limit: ${recommendation.personality.tolerance} cp. ${limits ? 'Set this node or time mode in the app to reproduce the fit. Board analysis and Test personality use the Depth slider.' : 'Selected using validation games.'}`
            : '';
        if(report.estimatedDepth != null)
            $('autofit-recommendation').textContent += ` Depth ${report.estimatedDepth} is an estimate from Elo ${report.depthRating}, not a tested depth. It will be applied to depth searches.`;
        const comparison = report.policyComparison;
        const stockfish = pairing ? report.recommendation.stockfish : null;
        $('autofit-maia-result').textContent = fusion
            ? `Fusion with this PBIN: ${(fusion.heldout.match * 100).toFixed(1)}% on ${fusion.heldout.moves} held-out moves. ${fusion.fallbackMoves} positions used Maia fallback, which bypasses tactical safety.`
            : blend
            ? `Fitted Stockfish, depth ${stockfish.settings.depth ?? 'budget'}: ${(report.match * 100).toFixed(1)}% on ${report.heldout.toLocaleString('en-US')} held-out moves. Maia 3 with this PBIN: ${(blend.heldout.match * 100).toFixed(1)}% on ${blend.heldout.moves.toLocaleString('en-US')}.`
            : comparison
            ? `Maia 3 without PBIN: ${(comparison.heldout.match * 100).toFixed(1)}% on ${comparison.heldout.moves.toLocaleString('en-US')} held-out moves. ${comparison.preferred ? 'Validation favors trying Maia 3' : 'Validation favors the fitted Stockfish personality'}. Set own and opponent Elo to ${comparison.settings.elo}.`
            : report.policyComparisonReason || 'Maia 3 was not compared in this fit.';
        $('autofit-results').hidden = false;
    }
    function timeframe() {
        return { player:$('autofit-player-name').value, period:$('autofit-period').value,
            from:$('autofit-from').value, to:$('autofit-to').value };
    }
    function updateCount() {
        invalidate();
        $('autofit-dates').hidden = $('autofit-period').value !== 'custom';
        try {
            const range = timeframe(), selected = periodGames(games, range);
            const count = selected.filter(game => [game.white, game.black].some(name => name.toLowerCase() === range.player.toLowerCase())).length;
            $('autofit-game-count').textContent = `${count.toLocaleString('en-US')} ${count === 1 ? 'game' : 'games'} in period (5 different games minimum).`;
            error('');
        } catch(failure) {
            $('autofit-game-count').textContent = '';
            error(failure.message);
        }
    }
    function updatePeriods() {
        const years = gameYears(games, $('autofit-player-name').value);
        $('autofit-period').replaceChildren(new Option('Latest month', 'recent-1'), new Option('Latest 3 months', 'recent-3'),
            new Option('Latest 6 months', 'recent-6'), new Option('Latest 12 months', 'recent'), new Option('All time', 'all'),
            ...years.map(year => new Option(String(year), String(year))), new Option('Custom dates', 'custom'));
        $('autofit-period').value = years.length ? 'recent-3' : 'all';
        updateCount();
    }
    $('autofit-file').onchange = async () => {
        const file = $('autofit-file').files[0];
        $('autofit-file').value = '';
        if(!file || reading || isBusy()) return;
        reading = true;
        const token = ++revision;
        setBusy(true);
        try {
            if(!/\.(pgn|txt)$/i.test(file.name)) throw new Error('Choose a .pgn or .txt game file.');
            if(file.size > maxPersonalityPgnBytes) throw new Error('Use a game file smaller than 100 MiB.');
            const contents = await file.text(), imported = readGames(contents), players = gamePlayers(imported);
            if(token !== revision) return;
            if(!players.length) throw new Error('No named players found in this file.');
            text = contents; games = imported;
            $('autofit-filename').textContent = file.name;
            $('autofit-player-name').replaceChildren(...players.map(player => new Option(`${player.name} (${player.games})`, player.name)));
            $('autofit-player-name').value = guessPlayer(file.name, players, games.length) || players[0].name;
            $('autofit-player-controls').hidden = false;
            updatePeriods(); status('');
        } catch(failure) {
            if(token === revision) {
                console.error('Auto-fit game import failed:', failure); error(failure.message);
            }
        } finally {
            if(token === revision) { reading = false; setBusy(false); }
        }
    };
    $('autofit-player-name').onchange = updatePeriods;
    for(const id of ['autofit-period', 'autofit-from', 'autofit-to']) $(id).onchange = updateCount;
    for(const id of ['autofit-features', 'autofit-moves', 'autofit-search', 'autofit-compare-maia'])
        $(id).onchange = () => { invalidate(); status(''); };
    maxLoss.oninput = () => { maxLossEdited = true; invalidate(); status(''); error(''); };

    function start(data) {
        if(isBusy() || worker) return;
        const actionHadFocus = Boolean(document.activeElement?.closest('.autofit-actions'));
        invalidate(); status('Starting'); error('');
        prepareCompletionAudio();
        setBusy(true);
        let job;
        try { job = new Worker(new URL('./personalityWorker.js?v=personality-no-wrapped', import.meta.url), { type:'module' }); }
        catch(failure) {
            console.error('Auto-fit worker could not start:', failure);
            error(failure.message); status('Fit failed'); setBusy(false);
            if(actionHadFocus) $('autofit-learn').focus({ preventScroll:true });
            return;
        }
        worker = job;
        const started = performance.now();
        let stage = null, stageStarted = started, remaining = null, estimateUpdatedAt = 0;
        const updateEta = () => {
            const now = performance.now();
            if(stage && (remaining === null || stage.completed === stage.total || now - estimateUpdatedAt >= 5000)) {
                remaining = estimateStageSeconds(stage.completed, stage.total, now - stageStarted);
                if(remaining !== null) estimateUpdatedAt = now;
            }
            const duration = value => {
                if(value < 60) return `${value}s`;
                if(value < 3600) return `${Math.ceil(value / 60)}m`;
                if(value < 86400) return `${Math.ceil(value / 3600)}h`;
                if(value < 31536000) return `${Math.ceil(value / 86400)}d`;
                return value <= 999 * 31536000 ? `${Math.ceil(value / 31536000)}y` : '>999y';
            };
            const eta = $('autofit-eta');
            const text = `${remaining == null ? 'Estimating' : `~${duration(remaining)} left`} | ${duration(Math.floor((now - started) / 1000))} elapsed`;
            eta.hidden = false;
            if(eta.textContent !== text) eta.textContent = text;
        };
        updateEta();
        etaTimer = setInterval(updateEta, 1000);
        updateActions(); $('autofit-stop').disabled = false;
        if(actionHadFocus) $('autofit-stop').focus({ preventScroll:true });
        function finish(message) {
            if(worker !== job) return;
            job.terminate(); worker = null;
            clearEta();
            setBusy(false);
            if(message.type === 'stopped') {
                updateActions(); $('autofit-stop').disabled = true;
                status('Stopped. Your personality was not changed.'); return;
            }
            if(message.type !== 'done') {
                updateActions(); $('autofit-stop').disabled = true;
                console.error('Auto-fit failed:', message.message || message);
                error(message.message || 'Unexpected Auto-fit response.'); status('Fit failed'); return;
            }
            result = message.result.profile;
            const report = message.result.report;
            const active = document.activeElement;
            const setupHadFocus = $('autofit-player').contains(active) && !active.closest('.autofit-actions');
            showReport(report);
            if(report.issues.length) error(`${report.issues.length} incomplete games. ${report.issues[0]}`);
            updateActions(); $('autofit-stop').disabled = true;
            if(setupHadFocus) $('autofit-apply').focus({ preventScroll:true });
            playCompletionSound();
        }
        job.onerror = failure => finish({ type:'error', message:failure.message || 'Auto-fit worker failed.' });
        job.onmessageerror = () => finish({ type:'error', message:'Unreadable Auto-fit worker response.' });
        job.onmessage = ({ data:message }) => {
            if(worker !== job) return;
            if(message.type === 'progress') {
                if(!stage || stage.stage !== message.stage || stage.total !== message.total || stage.completed > message.completed) {
                    stageStarted = performance.now();
                    remaining = null;
                }
                stage = message;
                progressStatus(message);
                updateEta();
            }
            else finish(message);
        };
        try { job.postMessage(data); }
        catch(failure) { finish({ type:'error', message:failure.message }); }
    }
    $('autofit-player').onsubmit = event => {
        event.preventDefault();
        if(!maxLoss.checkValidity()) { error('Choose a whole number from 0 to 1,000 cp for Max loss.'); return; }
        try { periodGames(games, timeframe()); }
        catch(failure) { error(failure.message); return; }
        const search = $('autofit-search').value;
        const searchLimits = search === 'depth' ? null : search.startsWith('nodes-')
            ? { nodes:Number(search.slice(6)) } : { movetimeMs:Number(search.slice(5)) };
        start({ type:'estimate', text, player:$('autofit-player-name').value, timeframe:timeframe(),
            binprop:$('autofit-features').value === 'binprop', maxSamples:Number($('autofit-moves').value), fitDepth:search === 'depth', searchLimits,
            compareMaia:$('autofit-compare-maia').checked,
            compareFusion:$('autofit-compare-maia').checked && search === 'depth', tolerance:Number(maxLoss.value) });
    };
    $('autofit-stop').onclick = () => {
        try { worker?.postMessage({ type:'stop' }); }
        catch(failure) {
            console.error('Could not stop Auto-fit:', failure);
            worker?.terminate(); worker = null; setBusy(false);
            clearEta();
            updateActions(); error(failure.message); status('Fit failed');
        }
    };
    $('autofit-clear').onclick = () => { invalidate(); error(''); };
    $('autofit-apply').onclick = () => {
        if(!result || isBusy()) return;
        const next = result;
        invalidate();
        applyProfile(next);
        syncTolerance(true);
        status('Result applied to the personality.');
    };
    return {
        invalidate,
        syncTolerance,
        cancel() {
            const wasBusy = reading || Boolean(worker);
            revision++; reading = false;
            clearEta();
            worker?.terminate(); worker = null; invalidate();
            status(''); error('');
            if(wasBusy) setBusy(false);
        }
    };
}
