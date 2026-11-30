import { performance } from 'node:perf_hooks';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { Chess } from '../../libraries/chessjs/chess.js';
import { binPropValues, pcfBinPropMotifs } from '../binprop-full.js';
import { binPropPerspective, chess } from '../binprop-chess.js';
import { moveFeatures, createPersonality, rankPersonality, rankPreparedPersonality, personalityPhase }
    from '../../../js/personality/personality.js';

// Saved positions from Pena tests plus special-move and terminal regression cases.
export const positions = [
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    'r2qk1nr/pp1n2pp/2p5/3pb3/8/2N4P/PPP1QP2/R1B1KB1R w KQkq - 2 11',
    'r1bq1rk1/p4ppp/n1pb4/1p1pN3/1P6/P2PB1P1/4PPBP/RN1Q1RK1 b - - 0 12',
    '2k4r/pp1n3p/6p1/2p2P2/3p1B2/P1nB1K1P/2P5/4R3 w - - 0 23',
    '3r4/1p3pk1/p5p1/3p3p/3b1r2/P6P/1PR1BPK1/5R2 w - - 2 5',
    '4n3/pp2k1p1/2p1p3/1P1NP3/8/P1q2R2/2P2p2/4bK2 b - - 0 35',
    '2k1R3/p7/1p6/6p1/3p2r1/P7/3K4/8 b - - 1 37',
    'rnbqkbnr/1pp1pppp/p7/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3',
    '4k3/8/8/r4pPK/8/8/8/8 w - f6 0 1',
    'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1',
    '7k/P7/8/8/8/8/8/K7 w - - 0 1',
    '4r2k/8/8/8/8/8/4R3/4K3 w - - 0 1',
    '7k/6Q1/5K2/8/8/8/8/8 b - - 0 1',
    '7k/8/5K1Q/8/8/8/8/8 b - - 0 1',
    '4k3/8/8/8/8/8/8/4K3 w - - 0 1'
];

const freshFen = (fen, pass) => {
    const fields = fen.split(' ');
    fields[5] = String(Number(fields[5]) + pass * 1000);
    return fields.join(' ');
};
function main() {
    const candidates = positions.map(fen => new Chess(fen).moves({ verbose:true }).slice(0, 4)
        .map(move => move.from + move.to + (move.promotion || '')));
    const timed = (name, run) => {
        const times = [];
        for(let pass = 1; pass <= 3; pass++) {
            const start = performance.now();
            run(pass);
            times.push(performance.now() - start);
        }
        return { name, milliseconds:times, medianMs:[...times].sort((a, b) => a - b)[1] };
    };
    const vectors = positions.map(fen => ['w', 'b'].map(side => binPropValues(fen, side)));
    const features = positions.map((fen, i) => moveFeatures(fen, candidates[i], { binprop:true }));
    const runtimeCandidates = candidates.map(moves => moves.map((code, index) => ({ code, cp:index ? -index * 10 : 0 })));
    const runtimeProfiles = [['MAT'], ['PS', 'KZ', 'FORK']].map(ids => ({
        ids, profile:createPersonality(ids.join('/'), Object.fromEntries(pcfBinPropMotifs
            .filter(motif => ids.includes(motif.code)).map(motif => [`binprop:${motif.id}`, 100])))
    }));
    const runtimeRanks = runtimeProfiles.map(({ ids, profile }) => positions.map((fen, index) => {
        const selectedIds = new Set(pcfBinPropMotifs.filter(motif => ids.includes(motif.code)).map(motif => `binprop:${motif.id}`));
        const selected = moveFeatures(fen, candidates[index], { binprop:true, binpropIds:ids });
        const expected = features[index].map(move => ({ ...move, features:Object.fromEntries(Object.entries(move.features)
            .filter(([id]) => !id.startsWith('binprop:') || selectedIds.has(id))) }));
        assert.deepEqual(selected, expected, `Requested runtime features: ${ids}: ${fen}`);
        const ranked = rankPersonality(profile, fen, runtimeCandidates[index]);
        assert.deepEqual(ranked, fullFeatureRank(profile, fen, runtimeCandidates[index]), `Runtime ranking: ${ids}: ${fen}`);
        return ranked;
    }));
    console.log('Runtime parity: requested features, complete rank order, scores and explanations match full30 for both profiles.');
    const results = [
        timed('full-cold-both-perspectives', pass => positions.forEach(fen =>
            ['w', 'b'].forEach(side => binPropValues(freshFen(fen, pass), side)))),
        timed('personality-basic-cold', pass => positions.forEach((fen, i) =>
            moveFeatures(freshFen(fen, pass + 10), candidates[i]))),
        timed('personality-30-binprop-cold', pass => positions.forEach((fen, i) =>
            moveFeatures(freshFen(fen, pass + 20), candidates[i], { binprop:true }))),
        timed('full-warm-both-perspectives', () => {
            for(let i = 0; i < 100; i++) positions.forEach(fen =>
                ['w', 'b'].forEach(side => binPropValues(fen, side)));
        }),
        timed('individual-motifs-cold', pass => positions.forEach(fen =>
            pcfBinPropMotifs.forEach(motif => motif.evaluate(binPropPerspective(freshFen(fen, pass + 30), fen.split(' ')[1]))))),
        timed('selective-MAT-cold-both-perspectives', pass => positions.forEach(fen =>
            ['w', 'b'].forEach(side => binPropValues(freshFen(fen, pass + 40), side, ['MAT'])))),
        timed('selective-PS-KZ-FORK-cold-both-perspectives', pass => positions.forEach(fen =>
            ['w', 'b'].forEach(side => binPropValues(freshFen(fen, pass + 50), side, ['PS', 'KZ', 'FORK']))))
    ];
    for(const result of results.filter(item => item.name.startsWith('selective-')))
        result.versusFull = results[0].medianMs / result.medianMs;
    for(const [index, { ids, profile }] of runtimeProfiles.entries()) {
        const full = timed(`runtime-${ids.join('-')}-full30-cold`, pass => positions.forEach((fen, i) =>
            fullFeatureRank(profile, freshFen(fen, pass + 60 + index * 20), runtimeCandidates[i])));
        const selected = timed(`runtime-${ids.join('-')}-selective-cold`, pass => positions.forEach((fen, i) =>
            rankPersonality(profile, freshFen(fen, pass + 70 + index * 20), runtimeCandidates[i])));
        selected.versusFull = full.medianMs / selected.medianMs;
        results.push(full, selected);
    }
    positions.forEach((fen, index) => moveFeatures(fen, candidates[index], { binprop:true }));
    results.push(timed('personality-30-binprop-warm-100-rounds', () => {
        for(let round = 0; round < 100; round++)
            positions.forEach((fen, index) => moveFeatures(fen, candidates[index], { binprop:true }));
    }));
    const report = { node:process.version, positions:positions.length, candidateCount:candidates.flat().length,
        runtimeCandidateCount:runtimeCandidates.filter(moves => moves.length > 1).flat().length,
        results, vectors, features, runtimeRanks };
    const compare = process.argv.indexOf('--compare');
    if(compare >= 0) {
        const baseline = JSON.parse(readFileSync(process.argv[compare + 1], 'utf8'));
        assert.deepEqual(vectors, baseline.vectors, 'Full motif vectors changed');
        assert.deepEqual(features, baseline.features, 'Personality features changed');
        if(baseline.runtimeRanks) assert.deepEqual(runtimeRanks, baseline.runtimeRanks, 'Runtime rankings changed');
        for(const result of results) {
            const before = baseline.results.find(item => item.name === result.name);
            if(before) result.speedup = before.medianMs / result.medianMs;
        }

        console.log('Parity: all 30 predicates, both perspectives, and candidate features unchanged.');
    }
    const output = process.argv.indexOf('--write');
    if(output >= 0) writeFileSync(process.argv[output + 1], JSON.stringify(report, null, 2));
    console.table(results.map(({ name, medianMs, speedup, versusFull }) => ({ name, medianMs, speedup, versusFull })));
    if(process.argv.includes('--python-parity')) pythonParity();
}

function fullFeatureRank(profile, fen, candidates) {
    if(candidates.length < 2) return rankPersonality(profile, fen, candidates);
    const features = moveFeatures(fen, candidates.map(candidate => candidate.code), { binprop:true });
    return rankPreparedPersonality(profile, { fen, candidates, eligible:candidates, binprop:true,
        phase:personalityPhase(fen), featuresByCode:new Map(features.map(move => [move.code, move])) });
}

export function representativePositions() {
    const result = [...positions];
    let random = 0x5eed;
    for(let game = 0; game < 4; game++) {
        const board = new Chess();
        for(let ply = 0; ply < 80; ply++) {
            result.push(board.fen());
            const moves = board.moves({ verbose:true });
            if(!moves.length) break;
            random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
            board.move(moves[random % moves.length]);
        }
    }
    return [...new Set(result)];
}

function pythonParity() {
    const input = representativePositions();
    const reference = spawnSync('python', ['-c', `
import chess, json, sys
result = []
for fen in json.load(sys.stdin):
    b = chess.Board(fen)
    moves = {}
    for move in b.legal_moves:
        b.push(move)
        moves[move.uci()] = b.fen(en_passant='fen')
        b.pop()
    result.append({
        'moves': moves,
        'attacks': [sorted(b.attacks(s)) for s in chess.SQUARES],
        'attackers': [[sorted(b.attackers(c, s)) for c in [False, True]] for s in chess.SQUARES],
        'pins': [[b.is_pinned(c, s) for c in [False, True]] for s in chess.SQUARES],
        'check': b.is_check()
    })
json.dump(result, sys.stdout)
`], { input:JSON.stringify(input), encoding:'utf8', maxBuffer:32 * 1024 * 1024 });
    if(reference.error) throw reference.error;
    assert.equal(reference.status, 0, reference.stderr);
    const expected = JSON.parse(reference.stdout);
    for(const [index, fen] of input.entries()) {
        const board = new chess.Board(fen), moves = {};
        for(const move of board.legal_moves) {
            board.push(move);
            moves[chessSquare(move.from_square) + chessSquare(move.to_square) + (move.promotion || '')] = board.board.fen();
            board.pop();
        }
        const sorted = values => [...values].sort((a, b) => a - b);
        assert.deepEqual({ moves,
            attacks:chess.SQUARES.map(s => sorted(board.attacks(s))),
            attackers:chess.SQUARES.map(s => [false, true].map(c => sorted(board.attackers(c, s)))),
            pins:chess.SQUARES.map(s => [false, true].map(c => board.is_pinned(c, s))),
            check:board.is_check() }, expected[index], `python-chess parity: ${fen}`);
    }
    console.log(`python-chess parity: ${input.length} positions, every legal resulting FEN, all attacks/attackers/pins.`);
}
const chessSquare = square => 'abcdefgh'[square % 8] + ((square >> 3) + 1);
if(process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
