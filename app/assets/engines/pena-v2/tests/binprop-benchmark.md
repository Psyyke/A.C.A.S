# BinProp CPU benchmark

From the repository root:

```powershell
node app\assets\engines\pena-v2\tests\binprop-benchmark.mjs --write binprop-before.json
# Capture "before" on the implementation being compared, then run the changed implementation:
node app\assets\engines\pena-v2\tests\binprop-benchmark.mjs --compare binprop-before.json --write binprop-after.json
node --test app\assets\engines\pena-v2\tests\binprop-chess.test.mjs app\assets\engines\pena-v2\tests\pcf-evidence.test.mjs app\assets\engines\pena-v2\tests\strategy.test.mjs app\assets\engines\pena-v2\tests\engine-coaching-input.test.mjs
```

The optional `--python-parity` flag requires an already installed `python-chess`.
It compares 330 saved/deterministically played positions against Python:
all square attacks, attackers, absolute pins, check status, legal moves, and every
resulting FEN (including raw en-passant squares). Missing Python/package errors
fail explicitly; this reference check is not required by the Node tests.

The timing corpus includes 15 saved opening/middlegame/endgame positions and
special-move/terminal regressions, both perspectives, and 52 candidate moves.
Each measurement reports three passes and their median. Cold passes change
only the fullmove number, preserving chess geometry while missing full-FEN
caches. Warm passes make 3,000 lookups per pass. Setup and parity checks are
outside timed regions. `--compare` asserts exact equality of all 30 predicate
vectors and the complete personality candidate feature results before
reporting speedup.

## Measured result

On Windows, Node v24.15.0, compared with the dirty-worktree implementation
captured immediately before this change (not an older Git HEAD), median times:

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Full 30 predicates, cold, both perspectives | 176.2 ms | 43.3 ms | 4.1x |
| Personality basic features, cold | 5.6 ms | 6.7 ms | 0.84x |
| Personality with all 30 BinProps, cold | 477.4 ms | 82.7 ms | 5.8x |
| Individual motif calls, cold | 158.2 ms | 11.8 ms | 13.4x |
| Full-vector cache lookups, warm (3,000 calls) | 309.6 ms | 1.6 ms | 193x |

This shared machine produced variable timings; earlier post-change runs gave
31 ms full / 71 ms personality. These are microbenchmarks, not browser fitting
throughput guarantees. **Cold evaluation did not reach 100x or basic-feature
speed parity**: personality with BinProps still takes about 12x the basic path.
The warm result measures cache-hit overhead, not 193x faster chess computation.

## Second pass

A later pass went after what was left in the profile. Median times on the same
machine and corpus, with `--compare` confirming that all 30 predicates, both
perspectives and every candidate feature stayed identical:

| Workload | Original | First pass | Second pass | Total speedup |
| --- | ---: | ---: | ---: | ---: |
| Full 30 predicates, cold, both perspectives | 176.2 ms | 28.1 ms | 12.2 ms | about 14x |
| Personality basic features, cold | 5.6 ms | 5.4 ms | 1.0 ms | about 5.7x |
| Personality with all 30 BinProps, cold | 477.4 ms | 73.2 ms | 24.7 ms | about 19x |
| Individual motif calls, cold | 158.2 ms | 11.0 ms | 3.9 ms | about 41x |

What changed:

- Attacks and attackers are worked out per square when asked, instead of
  building the whole attack graph for every position.
- Piece lists are built lazily, and pushing a move reuses a cached child
  position instead of building a new FEN key.
- `gives_check` and legality checks read attackers directly rather than
  playing the move and taking it back.
- Ordinary FENs go through a strict built-in parser. Anything unusual still
  falls back to Chess.js validation. Insufficient material is checked natively
  and matched Chess.js on 20,000 fuzzed positions.
- Personality features use a new `verboseMoves(fen)` export instead of
  Chess.js move generation. SAN is only worked out if something reads it.

The profile is now mostly the generated motif code itself. Cold BinProp
personality features still cost roughly 25x the basic path, so the 100x and
basic-speed targets were not reached. WebGPU wasn't used. Each position is a
handful of branchy checks on tiny boards, and the cost of moving data to the
GPU and back is larger than the work itself at these sizes.

## Implementation and correctness scope

The follow-up personality cache adds `personality-30-binprop-warm-100-rounds`
to the benchmark. In one checked run, a cold 52-candidate request took 26.1 ms
and one hundred repeated requests took 12.6 ms total, about 0.13 ms each.
That roughly 200x saving is feature reuse for adjustments, not a cold BinProp
speedup. Full cold calculation took 11.6 ms, still around the previous pass.
Machine contention moved these timings substantially. Selective runtime
ranking and shared A/B preparation reduce the requested work too.
The cache keeps separate FEN/history/motif/context keys and returns isolated
feature objects and context arrays. SAN remains lazy.

`binprop-chess.js` retains bounded (256-position) full-FEN sharing, but stores a
private 64-square signed typed board, piece lists, and a reusable forward/reverse
attack graph. Geometry is precomputed once. Legal move generation checks the
moving king using target-centric rays, without Chess.js SAN generation or its
per-result repeated legal generation. Push/pop restore private position
snapshots; caller-owned sets/maps/pieces/move arrays and diagnostic `board` and
`saved` snapshots cannot mutate shared state. Failed pushes leave the stack
unchanged. Null moves advance Python-compatible clocks and clear en passant.

Chess.js still validates any FEN the strict parser does not accept.
This remains the existing standard-chess compatibility subset, not a replacement
for all python-chess APIs, Chess960, or full invalid-position certification.
The generated upstream motif source, thresholds, catalog order, and generator
are unchanged. Node regression tests pin the pre-change predicate vectors and
compare move ordering/replay against Chess.js over the 330-position corpus.
The Python reference check passed for the same corpus.

No WebGPU path or GPU speed claim was added. The measured improvement comes
from removing object/SAN work and reusing tiny CPU board data; GPU offloading
would require a separate measured implementation of the branch-heavy predicates.

## Optional selective runtime evaluation

`binPropValues(fen, side, ids?)` accepts an optional **array of motif codes or
pinned IDs**, e.g. `['PS', 'KZ', 'FORK']`. Omission still returns the complete,
frozen 30-boolean vector in existing catalog order. An explicit selection returns
a frozen vector of the same length/order: requested slots are booleans and
unrequested slots are **`undefined`**, not false. Callers must consume only the
selected slots. An empty array computes no predicates. Invalid selections fail
explicitly; duplicate codes/IDs referring to the same motif are deduplicated.

The bounded cache can accumulate selected predicate results for a perspective.
Later full requests compute only missing predicates and are marked complete
only after all 30 are available. Later subset requests still mask unrequested
slots, even if the cache already contains a full evaluation. Previously returned
snapshots remain immutable and unchanged. Full-vector cache hits retain their
fast path. Auto-fit's `binprop:true` caller should continue requesting all 30;
runtime profiles may request only their active motif codes.

The CLI includes cold, both-perspective measurements for `MAT` alone and
`PS/KZ/FORK`. In a separate same-process run, full evaluation took 30.4 ms,
`MAT` took 1.5 ms (**20.5x** versus full), and `PS/KZ/FORK` took 9.2 ms (**3.3x**).
These reductions change the requested workload; they are **not** 100x speedups
for complete 30-predicate evaluation or promises about full fitting throughput.
Selective/full parity is covered across all 15 saved positions and both sides,
including cold partial-cache expansion, aliases, empty selections and masking
after a full cache hit.

## Actual runtime profile ranking

The same CLI now always benchmarks `rankPersonality` with default profiles
whose only nonzero weights are `MAT`, or `PS/KZ/FORK` (100 each). It compares:

- The current full30 `moveFeatures` path followed by `rankPreparedPersonality`.
- The actual selective `rankPersonality` path, including automatic active-code
  selection, feature extraction, scoring, ordering and explanations.

Both use the exact same 15 positions and first four legal candidate moves,
with synthetic CP values `0, -10, -20, -30` so all fit the default tolerance.
Both preserve the ranker's terminal/single-candidate short circuits: 51 of
the 52 candidates enter feature/scoring work. The full reference constructs
the prepared lookup/phase using full30 features with context disabled, matching
the context-free runtime profiles; it does not add unused learned-model context.
CP values are benchmark inputs, not engine evaluations.

Parity assertions run outside timing: all requested BinProp features and basic
features match full30, and the complete returned rankings, selection scores,
biases and explanation arrays are exactly equal. JSON reports include runtime
rankings so `--compare` also checks them when comparing new-format reports.
Cold FEN variants and three-pass medians follow the same method described above.

On Windows/Node v24.15.0:

| Runtime profile | Current full30 features + ranking | Actual selective ranking | Speedup |
| --- | ---: | ---: | ---: |
| MAT only | 71.0 ms | 13.1 ms | 5.4x |
| PS/KZ/FORK | 77.1 ms | 38.2 ms | 2.0x |

An earlier run measured 71.3/11.2 ms (6.4x) and 66.9/36.7 ms (1.8x),
respectively. Shared-machine variation remains material; the table above is
the final JSON roundtrip/reference-verification run, not a best-run selection.

Reproduce with `node app\assets\engines\pena-v2\tests\binprop-benchmark.mjs`.
The earlier legacy 477 ms measurement was full feature extraction across all
52 candidates, not this exact ranking workload with short circuits and scoring.
It cannot establish a comparable legacy runtime speedup; **no 100x legacy or
full-evaluation runtime claim is made**. Global BinProp/evidence/strategy tests
also passed after the selective runtime integration (63 tests).
