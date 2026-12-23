import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../../libraries/chessjs/chess.js';
import { sourceSentences } from '../formatting.js';
import { narrationParts, narrationPhrases } from '../narration.js';
import { PenaSpeech, neuralSpeechSegments, normalizeZonosAudio, speechPause, speechSegments } from '../speech.js';
import {
    ZONOS_PAUSE_SHORT,
    ZONOS_PAUSE_MEDIUM,
    decorateSpokenExpression,
    detectZonosEmotionMood,
    formatZonosPauses,
    normalizeZonosText,
    stableZonosSeed,
    stripSpeechEmotionTags,
    zonosControlsForText,
    zonosSpeechPlan
} from '../zonos-numbers.js';
import {
    QUIET_WATCH_AUTO_ALERTS,
    STEADY_PLAYER_AUTO_ALERTS,
    OPP_BLUNDER_HIDDEN_ALERTS,
    OPP_BLUNDER_LEAD_INS,
    THREAT_LEAD_INS,
    BLUNDER_OPENERS,
    SHOCKING_BLUNDER_OPENERS,
    CLUTCH_COMEBACK_OPENERS,
    pickAutoAlert,
    resetAutoAlertDecks,
    getAutoAlertStats
} from '../legacy/auto-alerts.js';

const wordCount = text => (String(text || '').match(/[\p{L}\p{N}'’-]+/gu) || []).length;

test('whole-sentence default keeps same-board sentences with commas as one ZONOS3 clip', () => {
    const queenHangFen = 'rnbqkb1r/pppp1ppp/5n2/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 3 3';
    const text = 'Your queen on h5 is just hanging to their knight on f6, and nothing can take back.';
    const phrases = narrationPhrases(text, queenHangFen, text, { rootColor: 'w' });
    assert.equal(phrases.length, 1, JSON.stringify(phrases.map(p => p.text)));
    assert.equal(phrases[0].text, text);

    const f7Fen = 'r1bqkb1r/pppp1ppp/2n2n2/4p1N1/2B1P3/8/PPPP1PPP/RNBQK2R b KQkq - 5 4';
    const multiComma = "Their knight on g5 and bishop on c4 both hit it, and it's only guarded by your king, so Nxf7 is the threat.";
    const multiPhrases = narrationPhrases(multiComma, f7Fen, multiComma, { rootColor: 'b' });
    assert.equal(multiPhrases.length, 1, JSON.stringify(multiPhrases.map(p => p.text)));
    assert.match(multiPhrases[0].text, /Knight takes F 7 is the threat\.$/);
});

test('extremely long (>50-word) sentences still split cleanly at a strong clause boundary near the middle', () => {
    const start = new Chess().fen();
    const longSentence = 'Your pieces are still sitting quietly on the back rank without active squares to control in the center or on the flanks, and if you delay castling much longer then their central pawns will march forward with tempo and open dangerous lines straight toward your uncastled king before your rooks can ever connect.';
    assert.ok(wordCount(longSentence) > 50);
    const phrases = narrationPhrases(longSentence, start, longSentence, { rootColor: 'w' });
    assert.equal(phrases.length, 2, JSON.stringify(phrases.map(p => p.text)));
    assert.ok(phrases.every(p => wordCount(p.text) >= 8), JSON.stringify(phrases.map(p => p.text)));
    assert.equal(phrases.map(p => p.text).join(' '), longSentence);
});

test('never emits isolated 1-word or 2-word ZONOS3 clips for openers, tails, or single-move pawn explanations', () => {
    const cases = [
        {
            fen: 'rnbqkb1r/pppp1ppp/5n2/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 3 3',
            rootColor: 'w',
            text: "Ooh, careful. Your queen on h5 is just hanging to their knight on f6, and nothing can take back. They'll play Nxh5 and win the queen for free."
        },
        {
            fen: 'r1bqkb1r/pp1n1ppp/2p1pn2/3p2B1/2PP4/2N2N2/PP2PPPP/R2QKB1R b KQkq - 2 6',
            rootColor: 'b',
            text: 'h6 hits their bishop on g5.'
        },
        {
            fen: 'r1bqkb1r/pp1n1ppp/2p1pn2/3p2B1/2PP4/2N2N2/PP2PPPP/R2QKB1R b KQkq - 2 6',
            rootColor: 'b',
            text: 'h6 hits their bishop on g5, and if they take your knight on f6, you recapture with your knight and the bishop is gone.'
        },
        {
            fen: 'r1bqk2r/2ppbppp/p1n2n2/1p2p3/4P3/1B3N2/PPPP1PPP/RNBQ1RK1 w kq - 2 7',
            rootColor: 'w',
            text: 'c3 covers d4 and makes a future d4 push more comfortable.'
        },
        {
            fen: 'r1bqk2r/3pbppp/p1n2n2/1pp1p3/4P3/1BP2N1P/PP1P1PP1/RNBQR1K1 w kq - 0 9',
            rootColor: 'w',
            text: 'd4 hits their pawn on c5 and their pawn on e5 at once, and if they trade, the lines open.'
        },
        {
            fen: '6k1/5ppp/8/8/8/8/5PPP/6K1 w - - 0 1',
            rootColor: 'w',
            text: 'h4 gives your king a little air off the back rank and keeps the pawn from getting cramped, nothing more.'
        },
        {
            fen: 'r1bqkb1r/pppp1ppp/2n2n2/4p1N1/2B1P3/8/PPPP1PPP/RNBQK2R b KQkq - 5 4',
            rootColor: 'b',
            text: 'No. Your h6 attacks their knight on g5, but that knight can still take f7.'
        }
    ];
    for(const { fen, rootColor, text } of cases) {
        const phrases = narrationPhrases(text, fen, text, { rootColor });
        assert.ok(phrases.length >= 1);
        if(phrases.length > 1) {
            for(const phrase of phrases) {
                assert.ok(wordCount(phrase.text) > 2, `Isolated <=2w clip "${phrase.text}" in ${JSON.stringify(phrases.map(p => p.text))}`);
            }
        }
    }

    // Single-move pawn sentence keeps both move arrow and consequence marks intact in the merged clip.
    const h6Fen = 'r1bqkb1r/pp1n1ppp/2p1pn2/3p2B1/2PP4/2N2N2/PP2PPPP/R2QKB1R b KQkq - 2 6';
    const h6Phrases = narrationPhrases('h6 hits their bishop on g5.', h6Fen, undefined, { rootColor: 'b' });
    assert.equal(h6Phrases.length, 1);
    assert.equal(h6Phrases[0].text, 'H 6 hits their bishop on g5.');
    assert.ok(h6Phrases[0].marks.some(m => m.cue?.references?.moves?.some(([from, to]) => from === 'h7' && to === 'h6')));
});

test('Black ellipsis prefixes (...d5, ...dxc6, ...Nbd7) are stripped cleanly before spoken SAN', () => {
    const f7Fen = 'r1bqkb1r/pppp1ppp/2n2n2/4p1N1/2B1P3/8/PPPP1PPP/RNBQK2R b KQkq - 5 4';
    const d5Text = 'Watch the f7 pawn. Playing ...d5 hits their bishop on c4 and takes the pressure off.';
    const d5Phrases = narrationPhrases(d5Text, f7Fen, d5Text, { rootColor: 'b' });
    const d5Spoken = d5Phrases.map(p => p.text).join(' ');
    assert.doesNotMatch(d5Spoken, /\.\.\./);
    assert.match(d5Spoken, /Playing D 5 hits their bishop on c4/);
    assert.ok(d5Phrases.every(p => wordCount(p.text) > 2), JSON.stringify(d5Phrases.map(p => p.text)));

    const ruyFen = 'r1bqkb1r/pppp1ppp/2n2n2/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
    const dxc6Text = 'Their best answer is ...dxc6, which takes your bishop.';
    const dxc6Phrases = narrationPhrases(dxc6Text, ruyFen, dxc6Text, { rootColor: 'w' });
    const dxc6Spoken = dxc6Phrases.map(p => p.text).join(' ');
    assert.doesNotMatch(dxc6Spoken, /\.\.\./);
    assert.match(dxc6Spoken, /Their best answer is D takes C 6, which takes your bishop\./);

    const pinFen = 'rnbqk2r/ppp1bppp/3p1n2/4p1B1/3PP3/2N2N2/PPP2PPP/R2QKB1R b KQkq - 2 5';
    const nbd7Text = "Nothing's hanging yet. ...Nbd7 is a sensible move.";
    const nbd7Phrases = narrationPhrases(nbd7Text, pinFen, nbd7Text, { rootColor: 'b' });
    assert.doesNotMatch(nbd7Phrases.map(p => p.text).join(' '), /\.\.\./);
    assert.ok(nbd7Phrases.some(p => p.text.startsWith('Knight from B to D 7')));
});

test('deduplicates spoken check and checkmate when prose repeats check or checkmate', () => {
    const b5Fen = 'r2qkb1r/p1pn1ppp/2p2n2/1p2p1B1/2B1P3/1QN5/PPP2PPP/R3K2R w KQkq - 0 10';
    const bxb5Text = 'Their pawn on b5 is hanging. Take it with Bxb5+, check, and the threat is gone.';
    const bxb5Phrases = narrationPhrases(bxb5Text, b5Fen, bxb5Text, { rootColor: 'w' });
    const bxb5Spoken = bxb5Phrases.map(p => p.text).join(' ');
    assert.doesNotMatch(bxb5Spoken, /check,\s*check/i);
    assert.match(bxb5Spoken, /Take it with Bishop takes B 5, check, and the threat is gone\./);

    const bxf7Fen = 'rnbqkb1r/ppp2ppp/5n2/4p3/2B1P3/1QN5/PPPP1PPP/R1B1K2R b KQkq - 1 6';
    const withCheckText = "Bxf7+ would have taken their pawn with check; now they'll likely play c6 to cover d5.";
    const withCheckSpoken = narrationPhrases(withCheckText, bxf7Fen, withCheckText, { rootColor: 'w' }).map(p => p.text).join(' ');
    assert.doesNotMatch(withCheckSpoken, /check\b[^.;]*\bwith check/i);
    assert.match(withCheckSpoken, /Bishop takes F 7 would have taken their pawn with check;/);

    const mateFen = '2rr2k1/pp3pp1/7p/1p2P3/8/P7/1P3PPP/3Q2K1 b - - 0 26';
    const mateSpoken = narrationPhrases('Rxd1#, delivering checkmate.', mateFen, undefined, { rootColor: 'b' }).map(p => p.text).join(' ');
    assert.doesNotMatch(mateSpoken, /checkmate,\s*delivering checkmate/i);
    assert.match(mateSpoken, /Rook takes D 1, delivering checkmate\./);

    // When prose does NOT repeat check, spoken SAN preserves ", check".
    const ideaText = 'Your bishop eyes f7, so Bxf7+ is a live idea.';
    const ideaSpoken = narrationPhrases(ideaText, bxf7Fen, ideaText, { rootColor: 'w' }).map(p => p.text).join(' ');
    assert.match(ideaSpoken, /Bishop takes F 7, check is a live idea\./);
});

test('multi-ply board transitions still preserve separate cues in narrationParts', () => {
    const fen = 'r1b1r1k1/ppp2ppp/8/8/1b6/8/PPP2PPP/R1B1R1K1 b - - 0 1';
    const line = narrationParts('Play Rxe1+ and then Bxe1 wins material.', fen, undefined, { rootColor: 'b' }).filter(part => part.cue);
    assert.ok(line.length >= 2, JSON.stringify(line.map(part => part.text)));
});

test('speechSegments merges isolated 1-2 word comma fragments and reaction openers without breaking quote, colon, or dash pauses', () => {
    const noMicroCases = [
        "Ooh, careful. Your queen on h5 is just hanging to their knight on f6, and nothing can take back.",
        "Nice O-O-O, that one is earned.",
        "Nice, Bg5. Your knight on f6 is attacked by that g5 bishop.",
        "h4 gives your king a little air off the back rank and keeps the pawn from getting cramped, nothing more.",
        "Nice castling. Your rook on d1 and bishop on g5 both aim at their knight on f6.",
        "They have to deal with that before anything else, and if they don't, Nxd1 follows."
    ];
    for(const text of noMicroCases) {
        const segments = speechSegments(text);
        assert.equal(segments.map(s => s.text).join(''), text);
        if(segments.length > 1) {
            for(const seg of segments) {
                assert.ok(wordCount(seg.text) > 2, `Isolated <=2w segment "${seg.text.trim()}" in ${JSON.stringify(segments.map(s => s.text.trim()))}`);
            }
        }
    }

    // Explicit punctuation pause contracts remain intact.
    assert.deepEqual(
        speechSegments('After Queen to H 6, check, F 4 blocks it.').map(s => s.text.trim()),
        ['After Queen to H 6, check,', 'F 4 blocks it.']
    );
    assert.deepEqual(
        speechSegments('Look here: the pawn moves. Then push.').map(s => s.text.trim()),
        ['Look here:', 'the pawn moves.', 'Then push.']
    );
    assert.ok(speechSegments('Here is the advice: "Stay calm" — keep going - be patient. Next sentence.').length >= 5);
});

test('Tier 2 ZONOS3 hardening: no verb-object or short-parenthetical splits, trailing 2-word speechSegments merge, and full SAN-to-TTS fidelity', () => {
    // 1. Short parenthetical "(c7 and f6)" stays inside its sentence clip rather than splitting mid-sentence.
    const tq22Fen = 'r1bq1rk1/ppn1bppp/2p2n2/3pp3/3PP3/2N2N2/PPP2PPP/R1BQKB1R b KQkq - 0 7';
    const tq22Text = "It's only guarded by e4 and the c3 knight, and both your knights (c7 and f6) are already hitting it.";
    const tq22Phrases = narrationPhrases(tq22Text, tq22Fen, tq22Text, { rootColor: 'b' });
    assert.equal(tq22Phrases.length, 1, JSON.stringify(tq22Phrases.map(p => p.text)));
    assert.doesNotMatch(tq22Phrases[0].text, /[()]/);

    // 2. Verb-object ("play h3") and conjunction-argument ("and maybe h5 or f3") never split mid-sentence.
    const tq08Fen = 'r1bqk2r/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 b kq - 0 6';
    const tq08Text = "They're trying to loosen the kingside with ...g5, gaining space and maybe ...h5 or ...f3 later, though right now that g5 pawn is just loose and undefended.";
    const tq08Phrases = narrationPhrases(tq08Text, tq08Fen, tq08Text, { rootColor: 'w' });
    assert.equal(tq08Phrases.length, 1, JSON.stringify(tq08Phrases.map(p => p.text)));

    // 3. Plan/threat SANs preserve checkmate (#), promotion (=Q), takes, and concise noun-phrase pawn pushes ("d4 break").
    const mateFen = 'rnb1k1nr/pppp1ppp/8/2b1p3/2B1P2q/8/PPPP1PPP/RNBQK1NR w KQkq - 2 4';
    const mateText = "The threat is Qxf2#, and their king has no escape square.";
    const mateSpoken = narrationPhrases(mateText, mateFen, mateText, { rootColor: 'b' }).map(p => p.text).join(' ');
    assert.match(mateSpoken, /Queen takes F 2, checkmate/);

    const promoFen = '8/4P2k/8/8/8/8/8/4K3 b - - 0 1';
    const promoText = 'The threat is e8=Q on the next turn.';
    const promoSpoken = narrationPhrases(promoText, promoFen, promoText, { rootColor: 'b' }).map(p => p.text).join(' ');
    assert.match(promoSpoken, /E 8, promotes to Queen/);

    const ruy19Fen = 'r1bq1rk1/4bppp/p2p1n2/npp1p3/4P3/2P2N1P/PPBP1PP1/RNBQR1K1 w - - 0 11';
    const ruy19Text = 'Their c5 will cover d4, so your d4 break gets less room.';
    const ruy19Spoken = narrationPhrases(ruy19Text, ruy19Fen, ruy19Text, { rootColor: 'w' }).map(p => p.text).join(' ');
    assert.match(ruy19Spoken, /your D 4 break gets less room/);
    assert.doesNotMatch(ruy19Spoken, /your pawn d2 to d4 break/i);

    // 4. Deduplicate "check checks" and later ", check" in the same clause.
    const g04Fen = 'r1bqkb1r/ppp2Npp/2n5/3np3/8/8/PPPP1PPP/RNBQKB1R b KQkq - 0 6';
    const g04Text = 'If they take it with ...Kxf7, Qf3+ checks their king and hits their knight on d5.';
    const g04Spoken = narrationPhrases(g04Text, g04Fen, g04Text, { rootColor: 'w' }).map(p => p.text).join(' ');
    assert.doesNotMatch(g04Spoken, /\bcheck\s+checks\b/i);
    assert.match(g04Spoken, /Queen to F 3 checks their king/);

    const ot17Fen = 'rn1qkbnr/ppp2p1p/3p2p1/4N3/2B1P1b1/2N5/PPPP1PPP/R1BQK2R b KQkq - 0 5';
    const ot17Text = 'Bxf7+ is the threat, check with the bishop also hitting their knight on g8.';
    const ot17Spoken = narrationPhrases(ot17Text, ot17Fen, ot17Text, { rootColor: 'w' }).map(p => p.text).join(' ');
    assert.doesNotMatch(ot17Spoken, /check\b[^.]*\bcheck/i);

    // 5. Trailing 2-word sentences ("Take it.", "Nice instinct.", "Nxc4 next.") merge in speechSegments without breaking mark boundaries.
    for(const text of [
        "Their bishop on c5 is hanging, so Qxc5 takes it clean and your pawn on a7 is safe. Take it.",
        "That's the whole idea: Nxc4 next.",
        "Their h7 pawn is hanging to your d3 bishop, and g3 gives your king a little air. Nice instinct."
    ]) {
        const segs = speechSegments(text);
        assert.equal(segs.map(s => s.text).join(''), text);
        if(segs.length > 1) assert.ok(segs.every(s => wordCount(s.text) > 2), JSON.stringify(segs.map(s => s.text)));
    }

    // 6. Contextual castling TTS grammar ("O-O tucks" -> "Castling kingside tucks", "Nice O-O-O." -> "Nice queenside castle.")
    const ruy9Fen = 'r1bqkb1r/1ppp1ppp/p1n2n2/4p3/B3P3/5N2/PPPP1PPP/RNBQ1RK1 b kq - 1 5';
    const ruy9Spoken = narrationPhrases('O-O tucks your king on g1 and puts your rook on f1.', ruy9Fen, undefined, { rootColor: 'w' }).map(p => p.text).join(' ');
    assert.match(ruy9Spoken, /Castling kingside tucks your king/);
    const opera23Fen = 'r3kb1r/pppnqppp/5n2/1B2p1B1/4P3/1Q6/PPP2PPP/2KR3R b kq - 2 12';
    const opera23Spoken = narrationPhrases('Nice O-O-O. Your rook on d1 now eyes d7.', opera23Fen, undefined, { rootColor: 'w' }).map(p => p.text).join(' ');
    assert.match(opera23Spoken, /Nice queenside castle\./);

    // 7. Participle modifier ("Qf3+, checking their king...") stays attached to Qf3+ instead of chopping into a bare 5-word clip.
    const g03Fen = 'r1bqkb1r/ppp2ppp/2n5/3np1N1/2B5/8/PPPP1PPP/RNBQK2R w KQkq - 0 6';
    const g03Text = 'If they take with ...Kxf7, you have Qf3+, checking their king and hitting their knight on d5 at the same time.';
    const g03Phrases = narrationPhrases(g03Text, g03Fen, g03Text, { rootColor: 'w' });
    assert.ok(g03Phrases.some(p => /Queen to F 3, checking their king/.test(p.text)), JSON.stringify(g03Phrases.map(p => p.text)));
});

test('ZONOS3 emotion steering and short pauses emit only reference-safe calibrated controls', () => {
    const FORBIDDEN_PREFIXES = ['identity.', 'pitch.', 'texture.', 'room.', 'accents_en.', 'accents_l1.'];
    const assertRefSafe = controls => {
        for(const [key, value] of Object.entries(controls)) {
            assert.ok(!FORBIDDEN_PREFIXES.some(p => key.startsWith(p)), `Control ${key} is not valid in reference mode`);
            assert.equal(typeof value, 'number');
            assert.ok(Number.isFinite(value));
        }
    };

    const praise = zonosSpeechPlan('Nice find. Putting your knight on d5 locks down the center.');
    assert.equal(praise.mood, 'praise');
    assertRefSafe(praise.controls);
    assert.ok(praise.controls['emotions.happy'] > 0 && praise.controls['emotions.serene'] > 0);
    assert.equal(praise.controls['delivery.conversational'], undefined, 'Avoid US conversational steering so Rally English reference cadence stays strong');
    assert.ok(praise.text.includes(ZONOS_PAUSE_SHORT), 'Short reaction opener gets natural ~0.25s pause marker');

    const warning = zonosSpeechPlan('Careful there. Their queen and bishop are both eyeing h7.');
    assert.equal(warning.mood, 'warning');
    assertRefSafe(warning.controls);
    assert.ok(warning.controls['emotions.interested'] > 0 && warning.controls['emotions.serene'] > 0);
    assert.equal(warning.controls['emphasis_nv_nodur.emphasis'], undefined, 'No harsh emphasis spikes that cause trailing high-pitch drift');
    assert.ok(warning.text.includes(ZONOS_PAUSE_SHORT));

    const comfort = zonosSpeechPlan("Don't beat yourself up over a hung piece. Everyone does it — take a breath.");
    assert.equal(comfort.mood, 'comfort');
    assertRefSafe(comfort.controls);
    assert.ok(comfort.controls['emotions.serene'] >= 0.5 && comfort.controls['emotions.content'] > 0);
    assert.ok(comfort.text.includes(ZONOS_PAUSE_MEDIUM), 'Em-dash maps to medium natural beat pause');

    const ellipsis = formatZonosPauses('Hold on... look at the back rank.');
    assert.ok(ellipsis.includes(ZONOS_PAUSE_MEDIUM), 'Mid-sentence ellipsis maps to medium beat pause');

    // Explicit inline tags override mood and are stripped before speaking (including browser TTS fallback).
    const tagged = zonosSpeechPlan('[warm] Keep your rook active [pause] and centralize your king.');
    assert.equal(tagged.mood, 'comfort');
    assert.doesNotMatch(tagged.text, /\[warm\]|\[pause\]/i);
    assert.ok(tagged.text.includes(ZONOS_PAUSE_SHORT));
    assert.equal(stripSpeechEmotionTags('[proud] Clean win.'), 'Clean win.');

    // Deterministic per-voice seed stays in valid 31-bit integer range and stable across calls.
    const s1 = stableZonosSeed('default_3c00e421e684f949');
    const s2 = stableZonosSeed('default_3c00e421e684f949');
    const s3 = stableZonosSeed('default_3765f0d1140c05c0');
    assert.equal(s1, s2);
    assert.notEqual(s1, s3);
    assert.ok(Number.isInteger(s1) && s1 > 0 && s1 < 0x7fffffff);
    assert.equal(detectZonosEmotionMood('Develop your bishop and castle.'), 'default');
    assertRefSafe(zonosControlsForText('Develop your bishop and castle.'));

    // Chess squares normalize to clean unquoted hyphenated form (no "A" quotes or swallowed ranks),
    // and neuralSpeechSegments keeps comma clauses intact as one smooth ZONOS3 clip.
    assert.equal(
        normalizeZonosText('It allows Bishop to A 6, attacking your rook on C 8.'),
        'It allows Bishop to A-six, attacking your rook on C-eight.'
    );
    assert.equal(
        normalizeZonosText('Rook from A to A 4 hits a pawn on a6.'),
        'Rook from the A-file to A-four hits a pawn on A-six.'
    );
    assert.equal(
        normalizeZonosText('Keep a pawn and a 4-hour lesson, then play a1 and Ba6.'),
        'Keep a pawn and a four-hour lesson, then play A-one and Ba6.'
    );
    assert.equal(formatZonosPauses('It allows Bishop to A-six,'), 'It allows Bishop to A-six.');
    // Trailing parentheticals become clean terminal clauses with a clear pause beforehand (no rising-tone ").").
    assert.equal(
        formatZonosPauses('Start with C-three (clears the diagonal for your queen on D-one).'),
        `Start with C-three, ${ZONOS_PAUSE_MEDIUM} clears the diagonal for your queen on D-one.`
    );
    assert.equal(
        formatZonosPauses('Play King to F-two (4 ways out) now.'),
        `Play King to F-two, ${ZONOS_PAUSE_MEDIUM} 4 ways out, now.`
    );
    const neuralSegs = neuralSpeechSegments('It allows Bishop to A 6, attacking your rook on C 8.');
    assert.equal(neuralSegs.length, 1);
    assert.equal(neuralSegs[0].text, 'It allows Bishop to A 6, attacking your rook on C 8.');

    const parenSegs = neuralSpeechSegments('Begin with Bishop to E 3 (covers F 2 to stop the Queen takes F 2 checkmate threat); after that, build toward C 4.');
    assert.equal(parenSegs.length, 3);
    assert.equal(parenSegs[0].text, 'Begin with Bishop to E 3.');
    assert.equal(parenSegs[1].text, 'Covers F 2 to stop the Queen takes F 2 checkmate threat.');
    assert.ok(parenSegs[1].pauseBefore >= 400, 'parenthetical aside gets a noticeable physical silence gap');
    assert.equal(parenSegs[2].text, 'After that, build toward C 4.');
    assert.ok(parenSegs[2].pauseBefore >= 300, 'clause after parenthetical gets a clean pause');

    // Very long (>22-word) sentences chunk into fresh <=22-word ZONOS3 clips at natural clause boundaries
    // without multiplying WebGPU calls on normal sentences.
    const longSegs = neuralSpeechSegments('Your knight on f3 controls the key central squares nicely, while your rook on a1 still waits for an open file to join the attack.');
    assert.ok(longSegs.length >= 2, `expected long sentence to split, got ${longSegs.length}`);
    assert.ok(longSegs.every(s => wordCount(s.text) <= 22), JSON.stringify(longSegs.map(s => s.text)));

    // Topic shifts get a relaxed natural beat (~620ms) while direct continuations keep the crisp 300ms pause.
    assert.equal(
        speechPause('White just played D 5, strengthening their center.', 'Your knight on B 8 is still waiting to move, so bring it into the game soon.'),
        620
    );
    assert.equal(
        speechPause('Your knight on F 3 is well placed.', 'Meanwhile, your king is still sitting in the center.'),
        620
    );
    assert.equal(
        speechPause('Your queen on H 5 is hanging to their knight on F 6.', 'They can take it with Knight takes H 5 and win it for free.'),
        300
    );
    assert.equal(
        speechPause('Nice find.', 'Putting your knight on D 5 locks down the center.'),
        300
    );
});

test('auto-alerts provides 400+ deadpan-friendly variations with zero em-dashes, zero duplicates, and full shuffle-deck rotation', () => {
    const stats = getAutoAlertStats();
    assert.ok(stats.total >= 400, `Expected >= 400 alert variations, got ${stats.total}`);
    const allPools = [
        ['quietWatch', QUIET_WATCH_AUTO_ALERTS],
        ['steadyPlayer', STEADY_PLAYER_AUTO_ALERTS],
        ['oppBlunderHidden', OPP_BLUNDER_HIDDEN_ALERTS],
        ['oppBlunderLeadIns', OPP_BLUNDER_LEAD_INS],
        ['threatLeadIns', THREAT_LEAD_INS],
        ['blunderOpeners', BLUNDER_OPENERS],
        ['shockingBlunderOpeners', SHOCKING_BLUNDER_OPENERS],
        ['clutchComebackOpeners', CLUTCH_COMEBACK_OPENERS]
    ];
    for(const [name, pool] of allPools) {
        const seen = new Set();
        for(const line of pool) {
            assert.doesNotMatch(line, /[—·]/, `${name} contains forbidden em-dash or dot: "${line}"`);
            assert.doesNotMatch(line, /improve your pieces/i, `${name} contains vague filler: "${line}"`);
            const low = line.toLowerCase().trim();
            assert.ok(!seen.has(low), `${name} has duplicate entry: "${line}"`);
            seen.add(low);
            if(name === 'steadyPlayer') {
                assert.ok(wordCount(line) <= 3, `steadyPlayer line must stay ultra-short (<=3 words): "${line}"`);
            }
        }
    }
    resetAutoAlertDecks();
    const drawn = new Set();
    for(let i = 0; i < QUIET_WATCH_AUTO_ALERTS.length; i++) {
        drawn.add(pickAutoAlert('quietWatch', QUIET_WATCH_AUTO_ALERTS, { recentCoachMessages: [] }, `fen-${i}`));
    }
    assert.equal(drawn.size, QUIET_WATCH_AUTO_ALERTS.length, 'Shuffle deck must visit every unique alert before repeating');
});

test('decorateSpokenExpression adds subtle spoken-only chuckle/relief/wince cues without double-stacking or mutating later sentences', () => {
    const banter = decorateSpokenExpression(
        "Got it, we'll keep the board intact and focus on smart, strategic moves instead!",
        { userText: "lol, let's not destroy the board since I still want to play on it!", sentenceIndex: 0 }
    );
    assert.equal(banter.expression, 'chuckle');
    assert.match(banter.text, /^(?:Heh|Haha), \uE003 Got it,/);
    assert.ok(banter.controls['emotions.happy'] > 0 && banter.controls['emotions.content'] > 0);

    // Sentence 2+ never gets an opening expression prepended.
    const second = decorateSpokenExpression(
        "We'll focus on smart moves instead.",
        { userText: 'lol funny', sentenceIndex: 1 }
    );
    assert.equal(second.expression, null);
    assert.equal(second.text, "We'll focus on smart moves instead.");

    // Already starts with an interjection -> never double-stacks ("Heh, Haha, ...").
    const noStack = decorateSpokenExpression(
        'Nice try, we keep the board intact.',
        { userText: 'lol', sentenceIndex: 0 }
    );
    assert.equal(noStack.expression, 'amused-tone');
    assert.equal(noStack.text, 'Nice try, we keep the board intact.');

    // Clutch save -> relieved "Whew," cue.
    const relief = decorateSpokenExpression(
        'That resource stopped their back-rank mate threat.',
        { userText: '', sentenceIndex: 0 }
    );
    assert.equal(relief.expression, 'relief');
    assert.match(relief.text, /^Whew, \uE003 /);

    // Stinging blunder -> empathetic "Oof," / "Ooh," cue.
    const wince = decorateSpokenExpression(
        'Dropping your queen hurts, so stay calm and keep playing.',
        { userText: '', sentenceIndex: 0 }
    );
    assert.equal(wince.expression, 'wince');
    assert.match(wince.text, /^(?:Oof|Ooh), \uE003 /);
});

test('multi-slide ZONOS playback survives a single-slide failure or empty buffer and finishes all remaining slides', async () => {
    const original = { window: globalThis.window, SpeechSynthesisUtterance: globalThis.SpeechSynthesisUtterance };
    const events = [];
    const browserSpoken = [];
    const errors = [];
    globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
    globalThis.window = {
        speechSynthesis: {
            getVoices: () => [{ voiceURI: 'en', lang: 'en-US' }],
            speak: utterance => {
                browserSpoken.push(utterance.text);
                utterance.onstart?.();
                utterance.onend?.();
            },
            cancel() {}
        }
    };
    const speech = new PenaSpeech(() => {}, err => errors.push(err.message));
    speech.zonosReady = true;
    speech.zonos = { dispose() { events.push('disposed'); }, cancelPending() {} };
    const t0 = performance.now();
    speech.context = {
        get currentTime() { return (performance.now() - t0) / 1000; },
        destination: {},
        createBuffer: (_, length, rate) => ({ duration: length / rate, copyToChannel() {} }),
        createBufferSource() {
            const node = {
                buffer: null,
                connect() {},
                stop() {},
                start(when = 0) {
                    const dur = node.buffer?.duration || 0.05;
                    const waitMs = Math.max(5, ((when + dur) - speech.context.currentTime) * 1000);
                    setTimeout(() => node.onended?.(), waitMs);
                }
            };
            return node;
        }
    };
    speech.unlock = async () => {};
    let call = 0;
    speech.request = async ({ text }) => {
        call++;
        if(call === 2) throw new Error('ZONOS returned invalid audio.');
        if(call === 3) return { audio: new Float32Array(0), sampleRate: 44100 };
        const pcm = new Float32Array(4410);
        pcm.fill(0.2);
        return { audio: pcm, sampleRate: 44100 };
    };
    const settings = { penaSpeech: 'zonos', penaSpeechRate: 1, languageCode: 'en', languageName: 'English' };
    const slides = [
        'Your best tactical target is Black pawn on H 5.',
        'On this middlegame board, loose enemy pieces come first.',
        'Watch the open file right away.',
        'Square F 4 is a lasting outpost hole for your knight.'
    ];
    try {
        slides.forEach((phrase, idx) => {
            speech.say(phrase, settings, () => {}, [], {
                onStart: () => events.push(`start:${idx}`),
                onEnd: () => events.push(`end:${idx}`)
            });
        });
        await speech.queue;
        await new Promise(resolve => setTimeout(resolve, 450));
        assert.equal(call, 4, 'All 4 slides must be attempted through ZONOS without poisoning the epoch');
        assert.equal(speech.zonosReady, true, 'Warm ZONOS runtime must remain ready across single-slide glitches');
        assert.equal(events.includes('disposed'), false, 'Single-slide error must not dispose warm ZONOS');
        assert.deepEqual(errors, []);
        assert.deepEqual(browserSpoken, [
            'On this middlegame board, loose enemy pieces come first.',
            'Watch the open file right away.'
        ]);
        for(let i = 0; i < slides.length; i++) {
            assert.ok(events.includes(`start:${i}`), `Missing start:${i} in ${JSON.stringify(events)}`);
            assert.ok(events.includes(`end:${i}`), `Missing end:${i} in ${JSON.stringify(events)}`);
        }
    } finally {
        speech.stop();
        Object.assign(globalThis, original);
    }
});

test('normalizeZonosAudio levels loud/clipped clips to consistent RMS with soft peak limiting', () => {
    const sampleRate = 44100;
    const loud = new Float32Array(4410);
    for(let i = 0; i < loud.length; i++) {
        loud[i] = Math.sin(i * 0.08) * 0.95;
    }
    const quiet = new Float32Array(4410);
    for(let i = 0; i < quiet.length; i++) {
        quiet[i] = Math.sin(i * 0.08) * 0.08;
    }
    const normLoud = normalizeZonosAudio(loud, sampleRate);
    const normQuiet = normalizeZonosAudio(quiet, sampleRate);
    const rmsOf = arr => Math.sqrt(arr.reduce((s, v) => s + v * v, 0) / arr.length);
    const peakOf = arr => arr.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    assert.ok(rmsOf(normLoud) < 0.35, `Loud clip must be attenuated cleanly, got rms=${rmsOf(normLoud)}`);
    assert.ok(peakOf(normLoud) <= 0.921, `Soft limiter must cap peaks <= 0.92, got ${peakOf(normLoud)}`);
    assert.ok(rmsOf(normQuiet) > rmsOf(quiet), 'Quiet clip should lift toward target loudness');
    assert.equal(normLoud[0], 0, 'Fade-in starts cleanly at 0');
    assert.equal(normLoud[normLoud.length - 1], 0, 'Fade-out ends cleanly at 0');
});

test('PenaSpeech.say awaits ZONOS prepare before calling speak or firing onStart, and handles stop during prepare', async () => {
    const events = [];
    let resolvePrepare;
    const makeSpeech = () => {
        const speech = new PenaSpeech(() => {}, err => events.push(`err:${err.message}`));
        speech.zonosReady = false;
        speech.zonos = { dispose() {}, cancelPending() {} };
        const t0 = performance.now();
        speech.context = {
            get currentTime() { return (performance.now() - t0) / 1000; },
            destination: {},
            createBuffer: (_, length, rate) => ({ duration: length / rate, copyToChannel() {} }),
            createBufferSource() {
                const node = {
                    buffer: null,
                    connect() {},
                    stop() {},
                    start(when = 0) {
                        const dur = node.buffer?.duration || 0.05;
                        const waitMs = Math.max(5, ((when + dur) - speech.context.currentTime) * 1000);
                        setTimeout(() => node.onended?.(), waitMs);
                    }
                };
                return node;
            }
        };
        speech.unlock = async () => {};
        speech.prepare = () => new Promise(resolve => {
            events.push('prepare:start');
            resolvePrepare = () => {
                events.push('prepare:done');
                speech.zonosReady = true;
                resolve();
            };
        });
        speech.request = async () => {
            events.push('request');
            const pcm = new Float32Array(2205);
            pcm.fill(0.15);
            return { audio: pcm, sampleRate: 44100 };
        };
        return speech;
    };

    const settings = { penaSpeech: 'neural', penaSpeechRate: 1, languageCode: 'en', languageName: 'English' };

    // 1. Happy path: must wait for prepare() before request() and onStart()
    const s1 = makeSpeech();
    try {
        s1.say('Develop your knight toward the center.', settings, () => {}, [], {
            onStart: () => events.push('start'),
            onEnd: info => events.push(`end:${Boolean(info?.interrupted)}`)
        });
        await new Promise(resolve => setTimeout(resolve, 25));
        assert.deepEqual(events, ['prepare:start'], 'Must not call request or fire onStart while ZONOS is still loading');
        resolvePrepare();
        await s1.queue;
        await new Promise(resolve => setTimeout(resolve, 200));
        assert.equal(events.indexOf('prepare:done') < events.indexOf('request'), true);
        assert.equal(events.indexOf('request') < events.indexOf('start'), true);
        assert.ok(events.includes('end:false'), `Expected clean end:false in ${JSON.stringify(events)}`);
    } finally {
        s1.stop();
    }

    // 2. Cancellation path: stop() while prepare() is pending prevents request() and onStart()
    events.length = 0;
    const s2 = makeSpeech();
    try {
        s2.say('Castle early to keep your king safe.', settings, () => {}, [], {
            onStart: () => events.push('start'),
            onEnd: info => events.push(`end:${Boolean(info?.interrupted)}`)
        });
        await new Promise(resolve => setTimeout(resolve, 25));
        assert.deepEqual(events, ['prepare:start']);
        s2.stop();
        resolvePrepare();
        await new Promise(resolve => setTimeout(resolve, 60));
        assert.equal(events.includes('request'), false, 'Cancelled speech must never call ZONOS speak');
        assert.equal(events.includes('start'), false, 'Cancelled speech must never fire onStart');
        assert.ok(events.includes('end:true'), `Expected end:true in ${JSON.stringify(events)}`);
    } finally {
        s2.stop();
    }
});

test('sourceSentences splits lowercase chess pawn moves and Black ellipses without breaking move numbers or abbreviations', () => {
    const reported = 'Because your knight on b1 still keeps your rooks separated, steering toward completing development and castling keeps your pieces working together instead of chasing loose tricks. d4 pushes that directly: it stakes a claim in the center.';
    assert.deepEqual(
        sourceSentences(reported).map(s => s.text),
        [
            'Because your knight on b1 still keeps your rooks separated, steering toward completing development and castling keeps your pieces working together instead of chasing loose tricks.',
            'd4 pushes that directly: it stakes a claim in the center.'
        ]
    );

    assert.deepEqual(
        sourceSentences('Watch the center. exd5 opens the e-file.').map(s => s.text),
        ['Watch the center.', 'exd5 opens the e-file.']
    );

    assert.deepEqual(
        sourceSentences('Stay alert. ...c5 hits your center.').map(s => s.text),
        ['Stay alert.', '...c5 hits your center.']
    );

    assert.deepEqual(
        sourceSentences('Play 12. Nf3 and castle.').map(s => s.text),
        ['Play 12. Nf3 and castle.']
    );

    assert.deepEqual(
        sourceSentences('Avoid flank grabs, e.g. h5 early.').map(s => s.text),
        ['Avoid flank grabs, e.g. h5 early.']
    );
});
