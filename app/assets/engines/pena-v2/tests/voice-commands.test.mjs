import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../../libraries/chessjs/chess.js';
import { matchVoiceCommand } from '../voice-commands.js';
import { buildVoiceHelloReply } from '../personality.js';

const ALL_ACTIONS = [
    'HINT', 'DEEPER_CLUE', 'SHOW_MOVE', 'BEST_MOVE', 'WHY', 'SHOW_LINE', 'SECOND_OPTION',
    'THREATS', 'WHAT_IF_PICKER', 'WHAT_IF_MOVE', 'MY_LAST_MOVE', 'THEIR_LAST_MOVE',
    'MAIN_PLAN', 'WORST_PIECE', 'PAWN_BREAKS', 'TRADES', 'KING_SAFETY', 'TARGETS_OUTPOSTS',
    'WHO_IS_BETTER', 'ENDGAME_GUIDE', 'CONCEPT_DEMOS', 'GAME_REVIEW', 'STOP', 'CLEAR_CHAT', 'HELLO', 'THANKS'
];

test('matches exact button names, aliases, and STT homophones', () => {
    const cases = [
        ['why', 'WHY'],
        ['Why?', 'WHY'],
        ['hint', 'HINT'],
        ['deeper clue', 'DEEPER_CLUE'],
        ['best move', 'BEST_MOVE'],
        ['second option', 'SECOND_OPTION'],
        ['2nd option', 'SECOND_OPTION'],
        ['main plan', 'MAIN_PLAN'],
        ['threats', 'THREATS'],
        ['threads', 'THREATS'],
        ['who is better', 'WHO_IS_BETTER'],
        ["who's winning", 'WHO_IS_BETTER'],
        ['trades', 'TRADES'],
        ['king safety', 'KING_SAFETY'],
        ['worst piece', 'WORST_PIECE'],
        ['pawn breaks', 'PAWN_BREAKS'],
        ['my last move', 'MY_LAST_MOVE'],
        ['their last move', 'THEIR_LAST_MOVE'],
        ['game recap', 'GAME_REVIEW'],
        ['review game', 'GAME_REVIEW'],
        ['concept lessons', 'CONCEPT_DEMOS'],
        ['show line', 'SHOW_LINE'],
        ['endgame guide', 'ENDGAME_GUIDE'],
        ['targets and outposts', 'TARGETS_OUTPOSTS'],
        ['what if', 'WHAT_IF_PICKER'],
        ['stop talking', 'STOP'],
        ['stop', 'STOP'],
        ['clear chat', 'CLEAR_CHAT']
    ];
    for(const [spoken, expected] of cases) {
        const res = matchVoiceCommand(spoken, ALL_ACTIONS);
        assert.equal(res?.actionId, expected, `Expected "${spoken}" -> ${expected}, got ${JSON.stringify(res)}`);
    }
});

test('resolves spoken "what if <move>" strictly against legal moves with homophones', () => {
    const startMoves = new Chess().moves({ verbose: true });
    const nf3 = matchVoiceCommand('what if knight f3', ALL_ACTIONS, { legalMoves: startMoves });
    assert.equal(nf3?.actionId, 'WHAT_IF_MOVE');
    assert.equal(nf3?.moveSan, 'Nf3');
    assert.equal(nf3?.moveUci, 'g1f3');

    const d4 = matchVoiceCommand('what if d4', ALL_ACTIONS, { legalMoves: startMoves });
    assert.equal(d4?.actionId, 'WHAT_IF_MOVE');
    assert.equal(d4?.moveSan, 'd4');

    const c4 = matchVoiceCommand('what if see four', ALL_ACTIONS, { legalMoves: startMoves });
    assert.equal(c4?.actionId, 'WHAT_IF_MOVE');
    assert.equal(c4?.moveSan, 'c4');

    const illegal = matchVoiceCommand('what if king e8', ALL_ACTIONS, { legalMoves: startMoves });
    assert.equal(illegal, null, 'Illegal spoken move must return null');

    const tacBoard = new Chess('r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 2 4');
    const tacMoves = tacBoard.moves({ verbose: true });
    const bxf7 = matchVoiceCommand('what if bishop takes f7', ALL_ACTIONS, { legalMoves: tacMoves });
    assert.equal(bxf7?.actionId, 'WHAT_IF_MOVE');
    assert.equal(bxf7?.moveSan, 'Bxf7+');

    const castle = matchVoiceCommand('what if castle kingside', ALL_ACTIONS, { legalMoves: tacMoves });
    assert.equal(castle?.actionId, 'WHAT_IF_MOVE');
    assert.equal(castle?.moveSan, 'O-O');
});

test('respects availableActions filtering and keeps STOP barge-in active', () => {
    const limited = ['HINT', 'WHY', 'STOP'];
    assert.equal(matchVoiceCommand('hint', limited)?.actionId, 'HINT');
    assert.equal(matchVoiceCommand('main plan', limited), null);
    assert.equal(matchVoiceCommand('stop', limited)?.actionId, 'STOP');
    assert.equal(matchVoiceCommand('why is this white bishop good', ALL_ACTIONS)?.actionId, 'WHY');
    assert.equal(matchVoiceCommand('the white rook', ALL_ACTIONS), null);
});

test('matches casual greetings without overriding coaching commands or long sentences', () => {
    assert.equal(matchVoiceCommand('hello', ALL_ACTIONS)?.actionId, 'HELLO');
    assert.equal(matchVoiceCommand('hey pena', ALL_ACTIONS)?.actionId, 'HELLO');
    assert.equal(matchVoiceCommand('hi', ALL_ACTIONS)?.actionId, 'HELLO');
    assert.equal(matchVoiceCommand('hey pena give me a hint', ALL_ACTIONS)?.actionId, 'HINT');
    assert.equal(matchVoiceCommand('hit', ALL_ACTIONS)?.actionId, 'HINT');
    assert.equal(matchVoiceCommand('white hit the knight', ALL_ACTIONS), null);
    assert.equal(matchVoiceCommand('what a nice day hi everyone right now too long', ALL_ACTIONS), null);
});

test('matches thanks variations without overriding coaching commands or long sentences', () => {
    for(const spoken of ['thanks', 'thank you', 'thanks pena', 'hey thanks', 'tanks', 'appreciate it', 'kiitos']) {
        assert.equal(matchVoiceCommand(spoken, ALL_ACTIONS)?.actionId, 'THANKS', `Expected "${spoken}" -> THANKS`);
    }
    assert.equal(matchVoiceCommand('thanks give me a hint', ALL_ACTIONS)?.actionId, 'HINT');
    assert.equal(matchVoiceCommand('thanks for nothing that was really quite long sentence', ALL_ACTIONS), null);
});

test('buildVoiceHelloReply avoids echoing user greeting, avoided lines, and back-to-back repeats', () => {
    for(let s = 0; s < 30; s++) {
        const rng = () => ((s * 0.137) % 1);
        assert.notEqual(buildVoiceHelloReply({ rng, userPhrase: 'yo' }), 'Yo.');
        assert.notEqual(buildVoiceHelloReply({ rng, userPhrase: 'yo pena' }), 'Yo.');
        assert.notEqual(buildVoiceHelloReply({ rng, userPhrase: 'hey' }), 'Hey.');
        assert.notEqual(buildVoiceHelloReply({ rng, avoid: ['Yo.'] }), 'Yo.');
    }
    let prev = buildVoiceHelloReply({ rng: () => 0.1 });
    for(let i = 0; i < 15; i++) {
        const next = buildVoiceHelloReply({ rng: () => 0.1 });
        assert.notEqual(next, prev, 'Back-to-back hello replies must not repeat');
        prev = next;
    }
});
