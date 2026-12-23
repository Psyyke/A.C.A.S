import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeMoveCausality, analyzeReplyFollowup } from '../board-analysis.js';
import { executeChipAction } from '../chip-engine.js';
import { ensureKnowledgePackLoaded } from '../knowledge-loader.js';
import { GameArcTracker } from '../game-arc.js';
import { Chess } from '../../libraries/chessjs/chess.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PACK_PATH = path.resolve(__dirname, '../knowledge-pack/archetype-paragraphs.json');

test('quiet positional motifs fire accurately on classic positions', () => {
    // KING_LUFT: back-rank shelter pawn push (h3 with king on g1)
    const luft = analyzeMoveCausality('6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1', 'h2h3', { playerColor: 'w' });
    assert.equal(luft.ok, true);
    assert.equal(luft.quietMotif?.kind, 'KING_LUFT');

    // FIANCHETTO_BISHOP: Bg2 onto the long diagonal
    const fianchetto = analyzeMoveCausality('rnbqkbnr/pppp1ppp/8/4p3/8/6P1/PPPPPPBP/RNBQK1NR w KQkq - 0 2', 'g2f3', { playerColor: 'w' });
    // Better real fianchetto: Bf1-g2
    const fian = analyzeMoveCausality('rnbqkbnr/pppppppp/8/8/8/6P1/PPPPPP1P/RNBQKBNR w KQkq - 0 1', 'f1g2', { playerColor: 'w' });
    assert.equal(fian.ok, true);
    assert.equal(fian.quietMotif?.kind, 'FIANCHETTO_BISHOP');
    assert.ok(fianchetto.ok === false || fianchetto.quietMotif?.kind !== 'FIANCHETTO_BISHOP');

    // CONNECTS_ROOKS: move queen off d1 so Ra1 and Rf1 see each other
    const conn = analyzeMoveCausality('r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R2Q1RK1 w - - 0 7', 'd1e2', { playerColor: 'w' });
    assert.equal(conn.ok, true);
    assert.equal(conn.quietMotif?.kind, 'CONNECTS_ROOKS');

    // CENTRAL_PERCH or OUTPOST_ANCHOR: knight moving to e5/d5
    const outpost = analyzeMoveCausality('r1bqk2r/ppp2ppp/2n5/3p4/3P4/5N2/PPP2PPP/R2QKB1R w KQkq - 0 8', 'f3e5', { playerColor: 'w' });
    assert.equal(outpost.ok, true);
    assert.ok(['OUTPOST_ANCHOR', 'CENTRAL_PERCH', 'CHALLENGES_ACTIVE_MINOR'].includes(outpost.quietMotif?.kind),
        `Expected outpost/central motif, got ${outpost.quietMotif?.kind}`);

    // BLOCKADE_PAWN: knight landing right in front of an isolated enemy pawn on d5
    const blockade = analyzeMoveCausality('4k3/8/8/3p4/8/2N5/8/4K3 w - - 0 1', 'c3d4', { playerColor: 'w' });
    const blk2 = analyzeMoveCausality('4k3/8/8/3p4/8/5N2/8/4K3 w - - 0 1', 'f3d4', { playerColor: 'w' });
    assert.equal(blk2.ok, true);
    assert.equal(blk2.quietMotif?.kind, 'BLOCKADE_PAWN');
    assert.equal(blockade.ok, false);

    // analyzeReplyFollowup emits quietMotifKind on POSITIONAL_REPLY
    const rep = analyzeReplyFollowup('6k1/5ppp/8/8/8/8/5PPP/4R1K1 b - - 0 1', analyzeMoveCausality('6k1/5ppp/8/8/8/8/5PPP/4R1K1 b - - 0 1', 'h7h6', { playerColor: 'w' }), { playerColor: 'w' });
    assert.equal(rep.kind, 'POSITIONAL_REPLY');
    assert.equal(rep.quietMotifKind, 'KING_LUFT');
});

test('archetype-paragraphs.json scales ^2 with zero duplicates and zero spoilers', () => {
    const raw = fs.readFileSync(PACK_PATH, 'utf8');
    const sizeMb = Buffer.byteLength(raw, 'utf8') / (1024 * 1024);
    const data = JSON.parse(raw);

    assert.ok(data.bucketCount >= 1024, `Expected >= 1024 buckets, got ${data.bucketCount}`);
    assert.ok(data.paragraphCount >= 8500, `Expected >= 8500 paragraphs, got ${data.paragraphCount}`);
    assert.ok(sizeMb < 2.5, `Expected < 2.5 MB JSON, got ${sizeMb.toFixed(2)} MB`);

    const seen = new Set();
    for (const [key, list] of Object.entries(data.buckets)) {
        const isSpoilerFree = key.startsWith('HINT:') || key.startsWith('DEEPER_CLUE:');
        for (const item of list) {
            assert.ok(!seen.has(item.text), `Duplicate text in ${key}: ${item.text}`);
            seen.add(item.text);
            if (isSpoilerFree) {
                assert.doesNotMatch(item.text, /\{(?:san|to|bestSan|rerouteSan|breakSan|threatSan|refutSan)\}/,
                    `Spoiler placeholder in ${key}`);
            }
        }
    }
});

test('executeChipAction renders clean prose with zero unreplaced slots across 2D buckets', async () => {
    await ensureKnowledgePackLoaded();
    const fen = 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R2Q1RK1 w - - 0 7';
    const topLines = [
        { uci: 'c1g5', san: 'Bg5', cp: 35, mate: null, pvUci: ['c1g5', 'h7h6', 'g5h4'] },
        { uci: 'c3a4', san: 'Na4', cp: 20, mate: null, pvUci: ['c3a4', 'c5b6'] }
    ];
    for (const actionId of ['BEST_MOVE', 'HINT', 'MAIN_PLAN', 'WHO_IS_BETTER', 'KING_SAFETY', 'TARGETS_OUTPOSTS', 'TRADES']) {
        const res = executeChipAction(actionId, { fen, playerColor: 'w', topLines });
        assert.ok(res.text.length > 20, `${actionId} produced short text: ${res.text}`);
        assert.doesNotMatch(res.text, /\{[a-zA-Z]+\}/, `Unreplaced slot in ${actionId}: ${res.text}`);
    }
    const eg = executeChipAction('ENDGAME_GUIDE', {
        fen: '8/8/8/3k4/8/3K4/3P4/8 w - - 0 40',
        playerColor: 'w',
        topLines: [{ uci: 'd3e3', san: 'Ke3', cp: 320, mate: null, pvUci: ['d3e3'] }]
    });
    assert.doesNotMatch(eg.text, /\{[a-zA-Z]+\}/, `Unreplaced slot in ENDGAME_GUIDE: ${eg.text}`);
});

test('game-arc reviewSlides order chronologically and preserve turningPoints + arrow invariant', () => {
    const tracker = new GameArcTracker({ playerColor: 'w' });
    const seq = [
        { san: 'e4', cpBefore: 20, cpAfter: 25, bestUci: 'e2e4' },
        { san: 'e5', cpBefore: 25, cpAfter: 20, bestUci: 'e7e5' },
        { san: 'Nf3', cpBefore: 20, cpAfter: 30, bestUci: 'g1f3' },
        { san: 'Nc6', cpBefore: 30, cpAfter: 25, bestUci: 'b8c6' },
        { san: 'Bb5', cpBefore: 25, cpAfter: -170, bestUci: 'f1c4' }, // smaller mistake first (move 3)
        { san: 'a6', cpBefore: -170, cpAfter: -165, bestUci: 'a7a6' },
        { san: 'Ba4', cpBefore: -165, cpAfter: -160, bestUci: 'b5a4' },
        { san: 'Nf6', cpBefore: -160, cpAfter: -155, bestUci: 'g8f6' },
        { san: 'Ng5', cpBefore: -155, cpAfter: -680, bestUci: 'e1g1' } // biggest blunder later (move 5)
    ];
    const chess = new Chess();
    let ply = 0;
    for (const step of seq) {
        ply++;
        const beforeFen = chess.fen();
        const mv = chess.move(step.san);
        assert.ok(mv, `Illegal move ${step.san}`);
        tracker.recordPly({
            ply,
            beforeFen,
            fen: chess.fen(),
            san: mv.san,
            uci: `${mv.from}${mv.to}${mv.promotion || ''}`,
            evalCp: step.cpAfter,
            prevEvalCp: step.cpBefore,
            deltaCp: step.cpAfter - step.cpBefore,
            bestUci: step.bestUci
        });
    }
    const debrief = tracker.buildGameDebrief('w', { result: 'loss' });
    // Biggest mistake stays turningPoints[0]
    assert.equal(debrief.turningPoints[0]?.rawSan, 'Ng5');
    // Slides themselves are chronological (move 3 Bb5 before move 5 Ng5)
    const slides = debrief.reviewSlides;
    assert.ok(slides.length >= 2);
    const bb5Idx = slides.findIndex(s => s.moveSan.includes('Bb5'));
    const ng5Idx = slides.findIndex(s => s.moveSan.includes('Ng5'));
    assert.ok(bb5Idx >= 0 && ng5Idx >= 0 && bb5Idx < ng5Idx, `Expected chronological order Bb5 < Ng5, got ${bb5Idx}, ${ng5Idx}`);

    for (const s of slides) {
        assert.equal(
            s.references.moves.length + s.references.plans.length + s.references.relations.length,
            s.references.arrows.length,
            `Arrow invariant violated on slide ${s.id}`
        );
        assert.doesNotMatch(s.spokenText, /where the game turned\.[^.]*turning point/i);
        assert.doesNotMatch(s.spokenText, /on move (\d+)[^.]*\bon move \1\b/i);
    }
});
