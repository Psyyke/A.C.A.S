import test from 'node:test';
import assert from 'node:assert/strict';
import { markdownPlain, spokenText } from '../formatting.js';
import { narrationPhrases } from '../narration.js';

test('markdown markers are removed from plain text', () => {
    assert.equal(markdownPlain('Open **Move Detail** and *relax*.'), 'Open Move Detail and relax.');
});

test('speech reads moves, castling and evals like a person', () => {
    const spoken = spokenText('**Rxe5** wins. Then O-O at +0.4.');
    assert.match(spoken, /Rook takes E 5/);
    assert.match(spoken, /Castle kingside/);
    assert.match(spoken, /plus 0\.4/);
    assert.doesNotMatch(spoken, /\*/);
});

test('speech pronounces the app name without changing its displayed spelling', () => {
    const text = 'A.C.A.S helps. Ask a.c.a.s, too.';
    assert.equal(markdownPlain(text), text);
    assert.equal(spokenText(text), 'A-CAS helps. Ask A-CAS, too.');
    assert.equal(spokenText('A.C.A.S.'), 'A-CAS.');
    assert.equal(spokenText('A.C.A.S.’s good.'), "A-CAS's good.");
    assert.equal(spokenText("A.C.A.S.'s settings."), "A-CAS's settings.");
    assert.equal(spokenText('A.C.A.Suffix'), 'A.C.A.Suffix.');
});

test('file-letter pawn names are separated in both speech paths, without changing the chat text', () => {
    const text = 'Your f-pawns can use the g-file.';
    assert.equal(markdownPlain(text), text);
    assert.equal(spokenText(text), 'Your F pawns can use the G file.');
    assert.equal(spokenText('The h-pawn supports the e-pawn.'), 'The H pawn supports the E pawn.');
    const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const spoken = narrationPhrases(text, fen).map(phrase => phrase.text).join(' ');
    assert.equal(spoken, 'Your F pawns can use the G file.');
});

test('speech does not double-announce check or checkmate when the surrounding phrase already says it', () => {
    assert.equal(spokenText('Rc8+, a check.'), 'Rook to C 8, a check.');
    assert.equal(spokenText('Play Rc8+, a forcing check on the back rank.'), 'Play Rook to C 8, a forcing check on the back rank.');
    assert.equal(spokenText('Rc8+ (check) wins the rook.'), 'Rook to C 8 (check) wins the rook.');
    assert.equal(spokenText('Rc8+, checking the king.'), 'Rook to C 8, checking the king.');
    assert.equal(spokenText('Give a forcing check with Rc8+.'), 'Give a forcing check with Rook to C 8.');
    assert.equal(spokenText('Rc8#, a back-rank mate.'), 'Rook to C 8, a back-rank mate.');
    assert.equal(spokenText('Play Rc8#, checkmate.'), 'Play Rook to C 8, checkmate.');
    // Still announces check / checkmate when the prose does not repeat it (or across a sentence break)
    assert.equal(spokenText('Play Rc8+.'), 'Play Rook to C 8, check.');
    assert.equal(spokenText('Play Rc8+. Check the back rank next.'), 'Play Rook to C 8, check. Check the back rank next.');
    assert.equal(spokenText('Play Rc8+, winning the bishop.'), 'Play Rook to C 8, check, winning the bishop.');
    assert.equal(spokenText('Play Rc8#.'), 'Play Rook to C 8, checkmate.');
    // Suppresses redundant "check" before checkmate/mate threats and "check checks" / "checkmate checkmates" in both speech paths
    assert.equal(
        spokenText("Your rook on c1 answers Black's Rxc1+ checkmate threat accurately."),
        "Your rook on C 1 answers Black's Rook takes C 1 checkmate threat accurately."
    );
    assert.equal(
        spokenText('to stop the Rxc1+ back-rank mate threat.'),
        'to stop the Rook takes C 1 back-rank mate threat.'
    );
    assert.equal(
        spokenText('Black is threatening Rxc1+, a forcing checkmate against your king.'),
        'Black is threatening Rook takes C 1, a forcing checkmate against your king.'
    );
    assert.equal(
        spokenText('Stop the back-rank mate threat Rxc1+.'),
        'Stop the back-rank mate threat Rook takes C 1.'
    );
    assert.equal(spokenText('Qc5+ checks your king.'), 'Queen to C 5 checks your king.');
    assert.equal(spokenText('Qd1# checkmates your king.'), 'Queen to D 1 checkmates your king.');
    assert.equal(spokenText("Black's Rxc1+ is dangerous."), "Black's Rook takes C 1, check is dangerous.");
    assert.equal(spokenText('That avoids checkmate. Play Rc8+.'), 'That avoids checkmate. Play Rook to C 8, check.');

    const backRankFen = '2rq2k1/5ppp/8/5b2/8/3B4/5PPP/2R3K1 b - - 0 24';
    const speakNarration = txt => narrationPhrases(txt, backRankFen).map(p => p.text).join(' ');
    assert.doesNotMatch(
        speakNarration("Your rook on c1 answers Black's Rxc1+ checkmate threat accurately."),
        /\bcheck\s+checkmate\b/i
    );
    assert.doesNotMatch(
        speakNarration('to stop the Rxc1+ back-rank mate threat.'),
        /\bcheck\s+back-rank\s+mate\b/i
    );
    assert.doesNotMatch(
        speakNarration('Black is threatening Rxc1+, a forcing checkmate against your king.'),
        /\bcheck,\s+a\s+forcing\s+checkmate\b/i
    );
    assert.doesNotMatch(
        speakNarration('Stop the back-rank mate threat Rxc1+.'),
        /,\s*check\b/i
    );
    assert.match(speakNarration("Black's Rxc1+ is dangerous."), /,\s*check\b/i);
    assert.match(speakNarration('That avoids checkmate. Play Rxc1+.'), /,\s*check\b/i);
});

test('speech deduplicates castling, promotion, and check phrasing across both spokenText and narrationPhrases', () => {
    const castleFen = 'r3kbnr/pppqpppp/2np4/8/3PP3/2N2N2/PPP2PPP/R1BQK2R b KQkq - 2 6';
    const castleLine = 'If Black replies with O-O-O, it tucks their king to safety while bringing the rook toward the center.';
    assert.equal(
        spokenText(castleLine),
        'If Black replies with castling queenside, it tucks their king to safety while bringing the rook toward the center.'
    );
    const castleNarr = narrationPhrases(castleLine, castleFen, castleLine, { rootColor: 'w' }).map(p => p.text).join(' ');
    assert.match(castleNarr, /replies with castling queenside, it tucks their king/i);
    assert.doesNotMatch(castleNarr, /castl\w*\s+queenside[^.]*castl/i);

    const promoFen = '8/3P2k1/8/8/8/8/6K1/8 w - - 0 50';
    const promoLine = 'd8=Q turns your passed pawn into a new queen.';
    assert.equal(spokenText(promoLine), 'D 8 turns your passed pawn into a new queen.');
    assert.equal(spokenText('Play d8=Q.'), 'Play D 8, promotes to Queen.');
    const promoNarr = narrationPhrases(promoLine, promoFen, promoLine, { rootColor: 'w' }).map(p => p.text).join(' ');
    assert.doesNotMatch(promoNarr, /promotes to Queen/i);
    assert.match(promoNarr, /turns your passed pawn into a new queen/i);

    const checkFen = 'rnbqkbnr/ppp2ppp/3p4/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3';
    const checkLine = "Bb5+ leads because it checks Black's king.";
    assert.equal(spokenText(checkLine), "Bishop to B 5 leads because it checks Black's king.");
    const checkNarr = narrationPhrases(checkLine, checkFen, checkLine, { rootColor: 'w' }).map(p => p.text).join(' ');
    assert.doesNotMatch(checkNarr, /,\s*check\b.*checks/i);
    assert.match(checkNarr, /Bishop to B 5 leads because it checks Black's king/i);
});
