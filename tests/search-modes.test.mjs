import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Chess } from '../app/assets/engines/libraries/chessjs/chess.js';
import { enginePosition, legalRootMoves } from '../app/assets/js/instance/enginePosition.js';
import { searchCommand } from '../app/assets/js/instance/searchCommand.js';
import { isLc0Engine } from '../app/assets/js/instance/lc0Engines.js';
import { parseClientMessage, validateUciCommand } from '../appServer/backend/uciCommand.js';

test('advanced search modes do not combine incompatible UCI limits', () => {
    const config = { advanced: true, depth: 12, nodes: 100, movetime: 5000, specificMoves: ' searchmoves e2e4' };
    assert.equal(searchCommand({ ...config, mode: 'standard' }).command, 'go nodes 100 searchmoves e2e4');
    assert.equal(searchCommand({ ...config, nodes: 0 }).command, 'go depth 12 searchmoves e2e4');
    assert.equal(searchCommand({ ...config, mode: 'movetime' }).command, 'go movetime 5000 searchmoves e2e4');
    assert.equal(searchCommand({ ...config, mode: 'infinite' }).command, 'go infinite searchmoves e2e4');
    assert.equal(searchCommand({ ...config, advanced: false, mode: 'movetime' }).command, 'go nodes 100 searchmoves e2e4');
    assert.equal(searchCommand({ advanced: false }).command, 'go depth 100');
    for(const movetime of [0, -1, 1.5, 100001, NaN, '5000'])
        assert.throws(() => searchCommand({ ...config, mode: 'movetime', movetime }), /Engine movetime/);
    assert.throws(() => searchCommand({ ...config, mode: 'invalid' }), /Unknown search mode/);
});

test('Calculation Server accepts bounded history without relaxing other command validation', () => {
    const history = 'position fen ' + 'x'.repeat(500) + ' moves' + ' e2e4'.repeat(2000);
    assert.ok(history.length > 8192);
    assert.doesNotThrow(() => validateUciCommand(history));
    const packet = JSON.stringify({ type: 'uci', msg: { command: history, profileName: 'default' } });
    assert.equal(parseClientMessage(packet).msg.command, history);
    const atLimit = 'position fen ' + 'x'.repeat(262144 - 'position fen '.length);
    assert.doesNotThrow(() => validateUciCommand(atLimit));
    assert.equal(parseClientMessage(JSON.stringify({ type: 'uci', msg: { command: atLimit } })).msg.command, atLimit);
    assert.throws(() => validateUciCommand(atLimit + 'x'), /too long/);
    assert.throws(() => parseClientMessage(JSON.stringify({ type: 'uci', msg: { command: atLimit + 'x' } })), /too long/);
    assert.throws(() => parseClientMessage(JSON.stringify({ type: 'uci', msg: { command: 'go ' + 'x'.repeat(4096) } })), /too long/);
    assert.throws(() => parseClientMessage(JSON.stringify({ type: 'other', msg: history })), /too long/);
    assert.throws(() => parseClientMessage(JSON.stringify({ type: 'uci', msg: { command: history, profileName: 'x'.repeat(4096) } })), /too long/);
    assert.throws(() => validateUciCommand('setoption ' + 'x'.repeat(512)), /too long/);
    assert.throws(() => validateUciCommand(history + '\nstop'), /forbidden/);
});

const source = readFileSync(new URL('../app/assets/js/instance/calculateBestMoves.js', import.meta.url), 'utf8');
const calculate = new Function('Chess', 'enginePosition', 'searchCommand', 'isLc0Engine',
    'setProfileBubbleStatus', 'updatePipData', 'updatePipHints', 'incrementUserUsageStat', 'setDynamicSettingsContext', 'legalRootMoves',
    `${source.replace(/^import .*;\r?\n/gm, '').replace('export default async function calculateBestMoves', 'async function calculateBestMoves')}
    return calculateBestMoves;`);

function fixture(settings = {}) {
    const chess = new Chess();
    const history = [{ fen: { full: chess.fen() } }];
    const move = chess.move('e4');
    history.push({ fen: { full: chess.fen() }, boardChanges: { from: move.from, to: move.to } });
    const commands = [], statuses = [], pip = [];
    const calculateBestMoves = calculate(Chess, enginePosition, searchCommand, isLc0Engine,
        (...args) => statuses.push(args), data => pip.push(data), () => {}, () => {}, () => {}, legalRootMoves);
    const config = { engineEnabled: true, reverseSide: false, onlyCalculateOwnTurn: false, alwaysMyTurn: false,
        maxMovetime: 0, advancedSearchMode: 'movetime', advancedSearchMovetime: 5000, ...settings };
    const vars = { chessVariants: ['chess'], chessVariant: 'chess', useChess960: false,
        usingAdvancedMode: true, useExternalChessEngine: true, engineSettingsReady: true,
        searchDepth: 12, engineNodes: 100, pendingCalculations: [] };
    const instance = {
        instanceID: 'test', currentFen: chess.fen(), gameStateHistory: history,
        configKeys: Object.fromEntries(Object.keys(config).map(key => [key, key])), pV: { default: vars },
        getPlayerColor: async () => 'w', syncDynamicSettings: async () => {},
        getConfigValue: async key => config[key], isPlayerTurn: async () => true,
        isPawnOnPromotionSquare: () => false, isEngineCalculating: () => vars.pendingCalculations.some(x => !x.finished),
        getEngineName: async () => 'external', sendMsgToEngine: async cmd => { commands.push(cmd); },
        engineStopCalculating: () => { commands.push('stop'); vars.pendingCalculations[0].stopRequested = true; },
        CommLink: {}, Interface: { removeMarkings() {} }, calculateBestMoves
    };
    globalThis.GET_PROFILES = async () => [{ name: 'default', config }];
    globalThis.FORMAT_VARIANT = value => value;
    globalThis.GET_BOARD_DIMENSIONS_FROM_FEN = () => [8, 8];
    globalThis.IS_PLAYER_ATTACKING_KING = () => false;
    return { instance, vars, config, commands, statuses, pip };
}

test('external calculation sends recorded history and engine time without depth or nodes', async () => {
    const { instance, vars, commands, pip } = fixture();
    await instance.calculateBestMoves(instance.currentFen);
    assert.match(commands[0], /^position fen .* moves e2e4$/);
    assert.equal(commands[1], 'go movetime 5000');
    assert.equal(vars.pendingCalculations[0].engineMovetime, 5000);
    assert.equal(pip.at(-1).movetime, 5000);
    assert.equal(vars.currentMovetimeTimeout, undefined);
});

test('Screenshare own-turn filtering survives startup and settings refreshes', async () => {
    const board = new Chess();
    const history = [{ fen: { full: board.fen() } }];
    for(const san of [null, 'e4', 'e5', 'Nf3', 'Nc6']) {
        if(san) {
            const move = board.move(san);
            history.push({ fen: { full: board.fen() }, boardChanges: { from: move.from, to: move.to } });
        }
        for(const forced of [false, true]) {
            const { instance, commands } = fixture({ onlyCalculateOwnTurn: true });
            instance.domain = 'Screenshare';
            instance.getPlayerColor = async () => 'b';
            instance.currentFen = board.fen();
            instance.gameStateHistory = history;
            await instance.calculateBestMoves(board.fen(), { skipValidityChecks: forced });
            assert.equal(commands.some(command => command.startsWith('go ')), board.turn() === 'b',
                `${san || 'start position'}, forced refresh: ${forced}`);
        }
    }
    const { instance, commands } = fixture({ onlyCalculateOwnTurn: false });
    instance.domain = 'Screenshare';
    instance.getPlayerColor = async () => 'b';
    instance.currentFen = new Chess().fen();
    instance.gameStateHistory = [{ fen: { full: instance.currentFen } }];
    await instance.calculateBestMoves(instance.currentFen, { skipValidityChecks: true });
    assert.ok(commands.some(command => command.startsWith('go ')), 'Disabling the setting still analyzes either side');
    const demand = fixture({ onlyCalculateOwnTurn: true, movesOnDemand: true });
    demand.instance.domain = 'Screenshare';
    await demand.instance.calculateBestMoves(demand.instance.currentFen, { specificMovesObj: { moves: ['e7e5'] } });
    assert.ok(demand.commands.some(command => command.endsWith('searchmoves e7e5')),
        'An explicit piece request still works on the opponent turn');
});

test('personality depth applies to ordinary chess depth searches without overriding other modes', async () => {
    for(const [settings, configure, expected] of [
        [{ advancedSearchMode:'standard' }, vars => { vars.engineNodes = 0; }, 'go depth 3'],
        [{ advancedSearchMode:'standard' }, vars => { vars.engineNodes = 0; vars.personality.depth = 1; }, 'go depth 1'],
        [{ advancedSearchMode:'standard' }, vars => { vars.engineNodes = 100; }, 'go nodes 100'],
        [{ advancedSearchMode:'movetime' }, () => {}, 'go movetime 5000'],
        [{ advancedSearchMode:'infinite' }, () => {}, 'go infinite'],
        [{ advancedSearchMode:'standard' }, vars => { vars.engineNodes = 0; vars.personality.strength = 0; }, 'go depth 12'],
        [{ advancedSearchMode:'standard' }, vars => { vars.engineNodes = 0; vars.useChess960 = true; }, 'go depth 12']
    ]) {
        const { instance, vars, commands } = fixture(settings);
        vars.personality = { strength:100, depth:3 };
        configure(vars);
        await instance.calculateBestMoves(instance.currentFen);
        assert.equal(commands[1], expected);
    }
});

test('a stale calculation never enters or leaves the Funneling preparation barrier', async () => {
    const { instance } = fixture();
    const currentFen = instance.currentFen;
    const staleFen = currentFen.replace(' b ', ' w ');
    let begins = 0, ends = 0;
    instance.suggestionMix = {
        begin: () => { begins++; return {}; },
        configure: async () => {},
        end: async () => { ends++; }
    };
    instance.currentFen = staleFen;
    await instance.calculateBestMoves(currentFen);
    assert.equal(begins, 0);
    assert.equal(ends, 0);
});

test('a position change during Funneling preparation releases the barrier', async () => {
    const { instance } = fixture();
    let release, begins = 0, ends = 0;
    const playerColor = new Promise(resolve => { release = resolve; });
    instance.getPlayerColor = () => playerColor;
    instance.suggestionMix = {
        begin: () => { begins++; return {}; },
        configure: async () => {},
        end: async () => { ends++; }
    };
    const calculation = instance.calculateBestMoves(instance.currentFen);
    instance.currentFen = instance.currentFen.replace(' b ', ' w ');
    release('w');
    await calculation;
    assert.equal(begins, 1);
    assert.equal(ends, 1);
});

test('external calculation sends the full long history within the server packet limit', async () => {
    const { instance, commands } = fixture();
    const chess = new Chess();
    instance.gameStateHistory = [{ fen: { full: chess.fen() } }];
    for(let i = 0; i < 1800; i++) {
        const move = chess.move(['Nf3', 'Nf6', 'Ng1', 'Ng8'][i % 4]);
        instance.gameStateHistory.push({ fen: { full: chess.fen() }, boardChanges: { from: move.from, to: move.to } });
    }
    instance.currentFen = chess.fen();
    await instance.calculateBestMoves(instance.currentFen);
    const position = commands[0];
    assert.ok(position.length > 8192);
    assert.equal(position.split(' moves ')[1].split(' ').length, 1800);
    const received = parseClientMessage(JSON.stringify({ type: 'uci', msg: {
        command: position, engineId: 'engine', instanceId: 'instance', profileName: 'default'
    } }));
    assert.equal(received.msg.command, position);
    assert.doesNotThrow(() => validateUciCommand(received.msg.command));
    assert.equal(commands[1], 'go movetime 5000');
});

test('missing budget defaults to 5000; invalid budget reports a warning and sends nothing', async () => {
    const defaults = fixture({ advancedSearchMovetime: null });
    await defaults.instance.calculateBestMoves(defaults.instance.currentFen);
    assert.equal(defaults.commands[1], 'go movetime 5000');
    const invalid = fixture({ advancedSearchMovetime: 0 });
    await invalid.instance.calculateBestMoves(invalid.instance.currentFen);
    assert.deepEqual(invalid.commands, []);
    assert.match(invalid.statuses[0][2], /Engine movetime/);
});

test('engine movetime ignores the external timer and incomplete history falls back to current FEN', async () => {
    const { instance, commands, vars, pip } = fixture({ maxMovetime: 10, advancedSearchMovetime: 5000 });
    instance.gameStateHistory[1].historyIncomplete = true;
    await instance.calculateBestMoves(instance.currentFen);
    assert.equal(commands[0], `position fen ${instance.currentFen}`);
    assert.equal(commands[1], 'go movetime 5000');
    assert.equal(pip.at(-1).movetime, 5000);
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(commands[2], undefined);
    clearTimeout(vars.currentMovetimeTimeout);
});

test('incomplete history keeps starting current-position searches on subsequent turns for local and external engines', async () => {
    for(const engine of ['external', 'rodent-v', 'lc0']) {
        const { instance, commands, vars } = fixture({ onlyCalculateOwnTurn: true });
        vars.useExternalChessEngine = engine === 'external';
        instance.getEngineName = async () => engine;
        const chess = new Chess();
        instance.gameStateHistory.push({ historyIncomplete: true, fen: { full: chess.fen() } });
        for(const moves of [[], ['e4', 'e5'], ['Nf3', 'Nc6']]) {
            for(const san of moves) chess.move(san);
            instance.currentFen = chess.fen();
            instance.gameStateHistory.push({ historyIncomplete: true, fen: { full: chess.fen() } });
            await instance.calculateBestMoves(instance.currentFen);
            assert.deepEqual(commands.splice(0), [`position fen ${chess.fen()}`, 'go movetime 5000'], engine);
            const calculation = vars.pendingCalculations.at(-1);
            assert.equal(calculation.goSent, true);
            calculation.finished = true;
        }
    }
});

test('infinite mode and disabled advanced settings choose the correct search', async () => {
    const infinite = fixture({ advancedSearchMode: 'infinite', movesOnDemand: true });
    await infinite.instance.calculateBestMoves(infinite.instance.currentFen, { specificMovesObj: { moves: ['e7e5'] } });
    assert.equal(infinite.commands[1], 'go infinite searchmoves e7e5');
    assert.equal(infinite.vars.pendingCalculations[0].isSearchInfinite, true);
    const basic = fixture();
    basic.vars.usingAdvancedMode = false;
    await basic.instance.calculateBestMoves(basic.instance.currentFen);
    assert.equal(basic.commands[1], 'go nodes 100');
    assert.equal(basic.vars.pendingCalculations[0].isSearchInfinite, false);
    const rodent = fixture();
    rodent.vars.usingAdvancedMode = false;
    rodent.vars.searchDepth = null;
    rodent.vars.engineNodes = 0;
    rodent.vars.useExternalChessEngine = false;
    rodent.vars.appliedSettings = { engineElo: 1000 };
    rodent.instance.getEngineName = async () => 'rodent-v';
    await rodent.instance.calculateBestMoves(rodent.instance.currentFen);
    assert.equal(rodent.commands[1], 'go depth 100');
    // Rodent's runtime announces its effective node limit before its PV lines.
    assert.equal(rodent.vars.pendingCalculations[0].isSearchInfinite, true);
});

test('3200 keeps unrestricted streaming for Stockfish, external engines and Rodent', async () => {
    for(const [engine, external] of [['stockfish-18-single', false], ['external', true], ['rodent-v', false]]) {
        const { instance, vars, commands } = fixture();
        Object.assign(vars, {
            usingAdvancedMode: false, useExternalChessEngine: external,
            searchDepth: null, engineNodes: 0, appliedSettings: { engineElo: 3200 }
        });
        instance.getEngineName = async () => engine;
        await instance.calculateBestMoves(instance.currentFen);
        assert.equal(commands[1], 'go depth 100', engine);
        assert.equal(vars.pendingCalculations[0].isSearchInfinite, true, engine);
    }
});

test('Max Movetime still stops standard and infinite searches', async () => {
    for(const mode of ['standard', 'infinite']) {
        const { instance, commands, vars } = fixture({ advancedSearchMode: mode, maxMovetime: 10 });
        await instance.calculateBestMoves(instance.currentFen);
        await new Promise(resolve => setTimeout(resolve, 40));
        assert.equal(commands.at(-1), 'stop');
        clearTimeout(vars.currentMovetimeTimeout);
    }
});

test('a board change still sends stop to an external movetime search', async () => {
    const source = readFileSync(new URL('../app/assets/js/AcasInstance.js', import.meta.url), 'utf8');
    const start = source.indexOf('    engineStopCalculating(profile, reason) {');
    const end = source.indexOf('    async recoverExternalEngineSearch(', start);
    assert.ok(start >= 0 && end > start);
    const stop = new Function(`return ({ ${source.slice(start, end)} }).engineStopCalculating;`)();
    const { instance, vars, commands } = fixture();
    instance.engineStopCalculating = stop;
    await instance.calculateBestMoves(instance.currentFen);
    instance.currentFen = 'a newer position';
    instance.engineStopCalculating(false, 'Board changed');
    assert.equal(commands.at(-1), 'stop');
    assert.equal(vars.pendingCalculations[0].stopRequested, true);
    clearTimeout(vars.currentStopTimeout);
});

test('own-turn filtering uses the requested FEN, not a newer packet turn during async settings reads', async () => {
    const { instance, commands } = fixture({ onlyCalculateOwnTurn: true, maxMovetime: 20 });
    const chess = new Chess();
    instance.currentFen = chess.fen();
    instance.gameStateHistory = [{ fen: { full: chess.fen() } }];
    instance.isPlayerTurn = async () => false;
    await instance.calculateBestMoves(instance.currentFen);
    assert.equal(commands[1], 'go movetime 5000');
    clearTimeout(instance.pV.default.currentMovetimeTimeout);
});

test('king-attack guard checks the analyzed turn so opponent replies to check are still analyzed', async () => {
    const globalsSource = readFileSync(new URL('../app/assets/js/globals.js', import.meta.url), 'utf8');
    const fnStart = globalsSource.indexOf('function IS_PLAYER_ATTACKING_KING(');
    const fnEnd = globalsSource.indexOf('\nfunction ', fnStart + 1);
    const isAttackingKing = new Function(`${globalsSource.slice(fnStart, fnEnd)}; return IS_PLAYER_ATTACKING_KING;`)();

    // 1. e4 f6 2. Qh5+ — White just delivered check, so Black is to move.
    const checkFen = 'rnbqkbnr/ppppp1pp/5p2/7Q/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 1 2';

    const oppTurn = fixture({ onlyCalculateOwnTurn: false, alwaysMyTurn: false });
    globalThis.IS_PLAYER_ATTACKING_KING = isAttackingKing;
    oppTurn.instance.currentFen = checkFen;
    oppTurn.instance.gameStateHistory = [{ fen: { full: checkFen } }];
    await oppTurn.instance.calculateBestMoves(checkFen);
    assert.equal(oppTurn.commands[1], 'go movetime 5000', 'legal opponent turn after our check must still be analyzed');

    const forcedOwnTurn = fixture({ onlyCalculateOwnTurn: false, alwaysMyTurn: true });
    globalThis.IS_PLAYER_ATTACKING_KING = isAttackingKing;
    globalThis.REVERSE_FEN_TURN = fen => fen.replace(' b ', ' w ');
    forcedOwnTurn.instance.currentFen = checkFen;
    forcedOwnTurn.instance.gameStateHistory = [{ fen: { full: checkFen } }];
    await forcedOwnTurn.instance.calculateBestMoves(checkFen);
    assert.deepEqual(forcedOwnTurn.commands, [], 'alwaysMyTurn flipping turn onto the checking side must still bail out');

    const reverseForced = fixture({ onlyCalculateOwnTurn: false, alwaysMyTurn: true, reverseSide: true });
    globalThis.IS_PLAYER_ATTACKING_KING = isAttackingKing;
    reverseForced.instance.currentFen = checkFen;
    reverseForced.instance.gameStateHistory = [{ fen: { full: checkFen } }];
    await reverseForced.instance.calculateBestMoves(checkFen);
    assert.equal(reverseForced.commands[1], 'go movetime 5000', 'alwaysMyTurn + reverseSide analyzing Black is still legal');

    const illegalFen = 'rnbqkbnr/ppppp1pp/5p2/7Q/4P3/8/PPPP1PPP/RNB1KBNR w KQkq - 1 2';
    const illegal = fixture({ onlyCalculateOwnTurn: false, alwaysMyTurn: false });
    globalThis.IS_PLAYER_ATTACKING_KING = isAttackingKing;
    illegal.instance.currentFen = illegalFen;
    illegal.instance.gameStateHistory = [{ fen: { full: illegalFen } }];
    await illegal.instance.calculateBestMoves(illegalFen);
    assert.deepEqual(illegal.commands, [], 'truly illegal FEN where side to move attacks enemy king must bail out');
});
