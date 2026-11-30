# Chess personalities

BookSmith's Personality Books tab builds PBIN files and can learn a personality
from games with Auto-fit. Export a PBIN to use it in the app. The app loads each file into its
selected settings scope, just like other profile settings. The complete profile
is saved in configuration, so app backups need no separate file or browser database.
Opening books remain separate.

There are 35 basic move preferences and 30 pinned Pena BinProp position heuristics.
Positive weights favor a feature, negative weights avoid it and zero is neutral.
The basic features include geometric approximations. Material risk is undefended
exposure, not a proven sacrifice. BinProp changes compare position features from
the moving side's perspective, not a verified tactical continuation. Retreats,
flank pawn moves and early queen moves can distinguish quieter or unconventional
choices without extra engine searches. A few habits read the last two moves too,
like recapturing, moving the same piece again, answering near the opponent's
last move or saving an attacked piece. They stay at zero without history.

## Move selection

The app requests at least eight candidates for an active personality but keeps
the configured number of visible suggestions. The original evaluations remain
unchanged. Feature bias adds at most 50 cp in either direction and only reorders
moves within the configured loss limit, capped at 1,000 cp. A higher limit can
allow much weaker moves, but does not force them. Lower engine priority gives
the preferences more room to choose them.
New BookSmith personalities and presets use engine priority 25, so preferences
get more room inside that limit. Existing personalities keep their saved value.
Older files without engine priority still use 100. Influence and phase controls
scale the adjustment too. Original engine scores and warning thresholds stay intact.

Mate scores, incomplete scores, concealed hints, learning mode, warning-only
hints and nonstandard chess keep their original selection behavior.
Funneling keeps profile shares, category percentages and book weights, unless
Follow personality habits swaps in the learned rates below. Personality
preferences act only inside the selected scored engine category.
Its loss limit is relative to the best move in that selected category.
Without a learned model, all-zero preferences leave selection unchanged.
Zero influence leaves selection unchanged too.

## Player estimates and testing

Auto-fit accepts PGN or text files up to 100 MiB, matching the game exporter, and needs
at least five distinct games and enough usable player moves.
It learns a compact repertoire of up to 10,000 positions from the first 24 plies
of training games, with up to four moves per position. The exact board, side,
castling and en-passant state identify a position, while move counts resolve
repeated choices. Validation and held-out games never enter that repertoire.

Style fitting spreads its budget across games and the whole length of each
selected game, with no six-move or 200-ply cutoff. Training moves defaults to
6,000, with 1,200, 24,000 and 60,000 also available. Smaller files use fewer.
Stockfish 17 lite WASM finds up to sixteen candidates per position. BookSmith Auto-fit starts with the median player rating from
training-game WhiteElo and BlackElo tags. It uses an approximate rating-to-depth
chart, then compares that depth and its neighbors within two plies. Each depth
gets up to 64 training probes and 48 validation probes. Short rule fits compare
the combined engine and personality, not just the engine's first choice.
Ties prefer better neutral agreement, then lower loss, then the earlier depth.
Without usable ratings it starts with 5 and compares 1, 2, 3, 4, 6 and 8 too.
It favors unseen middlegame positions when there are enough. This is a quick
estimate, not an exhaustive search for
the best depth and style combination. The chart is a rough starting point, not
an Elo measurement. High depths can make fitting much slower.
Validation and held-out game splits each check up to 3,000 moves, so a
difference of one or two points can still be noise. Auto-fit compares loss
limits of 100, 200, 300, 400 and 1,000 cp, plus the **Max loss (cp)** input,
on validation games without exceeding that input. The input starts with the
current personality's slider value and Auto-fit never raises the style
limit above the input. Applying a fit replaces the personality's Max loss with
the selected limit, which can be lower. A wider limit can imitate weaker
moves, so choose how much room you want before starting. A tight limit can
leave too few style samples. In that case the report explains why it kept
opening memory and learned habits without a new style model.
The report includes engine match,
repertoire match and combined player match separately. Candidate coverage and
loss-limit coverage show where the engine or configured safety bound prevents
imitation. The app requests up to sixteen candidates when an active profile has
a repertoire, but still shows the user's configured number of suggestions.

Features are prepared once and shared by fitting and runtime-equivalent checks.
Parsing shares replay histories, but each sampled move sees only earlier plies.
Typed-array boards, precomputed movement rays and 64-by-64 attack matrices
replace repeated board-query objects for basic features. Legal moves still
come from Chess.js. Numeric moves preserve castling, en passant, promotions
and clocks exactly. Repeated engine searches within an estimate are cached.
Rule fitting uses dense Float64 matrices and regularized softmax cross-entropy
with Adam updates.
BinProp shares typed board geometry, attack masks and bounded full-FEN query
caches across all its callers. Legal queries omit unnecessary SAN generation.
Moves and perspective changes switch caches, and returned collections remain
isolated. Runtime personality ranking requests only the motifs used by weights
or learned model inputs. Full BinProp fitting still calculates all 30 motifs.
Auto-fit tests four engine priorities and two influence levels on validation games.
The gradient respects the same bias clipping as runtime selection.

It also trains a small contextual neural network. Its inputs include basic
feature changes, both sides' position summaries, phase, piece, square geometry,
king files, material, target defenders and promotions, every newer rule by name
and the candidate's engine rank and gap to the best move. A 16-unit tanh layer
learns interactions instead of treating every preference independently.
Models can also add 768 piece-square channels, aligned to the moving side.
Those channels are stored as 64 signed piece codes and expanded sparsely.
Sparse matrix packing skips zero inputs during minibatch Adam training.
Engine priority is learned jointly. Two regularization settings are compared
on validation games, with the same loss bound and influence controls as rules.
The report identifies the retained model. Learned style scales its contribution
without removing manual rules or repertoire.

The split is by game, but familiar opening positions can appear in more than one
split. The reported match rates are samples, not proof of imitation or Elo.
Known repertoire positions do not train or validate general style weights.
When there are at least ten usable middlegame training moves and five new
middlegame validation moves, Auto-fit prefers those for style learning and
selection. Otherwise it uses all available new positions. Opening and endgame
style influence stay off unless their own new validation moves show a clear
paired improvement over neutral play. The separate learned opening repertoire
is still available.
Validation also excludes positions sampled in style training. New-position
match and log loss exclude both kinds of remembered positions. A recorded move
outside the candidate set or selected loss limit contributes the loss of a
probability floor of 1e-12, rather than disappearing from the denominator.
Always read it alongside candidate and loss-limit coverage.
Learned rule weights are written to the sliders. They are kept when they lower
validation log loss without losing matches against the plain engine order. The
context model then trains on top of them, with the slider style as a fixed
offset, so it only learns what the rules miss. The combined result is kept when
it wins clearly more validation moves than it loses, a paired sign test.
Otherwise the slider weights stay, or style stays neutral when even they don't
help, while the learned repertoire remains active. This safeguard is not a
statistical guarantee. Basic rule fitting uses 35 features.
Basic + BinProp also uses all 30 position heuristics and is a bit slower.

Interactive analysis and parallel batch play default to the bundled
single-threaded Stockfish 17 lite WASM engine. A fitted engine recommendation
switches the preview and test worker to its Maia, Fusion or Stockfish backend.
The preview keeps its
transposition table, and batches clear it at each new game rather than every
move. Calibration keeps fresh searches so results do not depend on search order.
No GPU, model download or isolation headers are required for Stockfish 17 lite.
Explicit Stockfish 19 threading needs SIMD and cross-origin isolation and is
not assumed to be faster. The Depth slider ranges from 1 to 18 and controls both the board and
test games. Higher depths can be much slower. Depth is saved in the personality
and applied to ordinary chess depth searches in the app while its influence is
on. Node, movetime and infinite modes keep their own limits, as do Lc0, learning,
warning-only and variant searches. Max Movetime can still stop a search early.
Older personalities without a depth keep the app's configured search depth.
Batches alternate colors against the same neutral engine and cycle
eight paired opening starts. Up to 16 boards can run at once, limited by the
number of games. More boards use more CPU and memory. Repeated starts are not
independent statistical trials. The default limit is 320 plies. Capped games remain unfinished, not draws,
and are shown in the report only when any games reach the limit.
Reports include the percentage of personality moves that differ from Base's top
choice, mean evaluation loss, win percentage, feature rates and PGNs. The changed
percentage uses all personality moves across the batch, with counts in its help.
Win percentage counts wins against Base among finished games.
Draws count as finished games, while unfinished games are excluded.
The table calls the unmodified engine Base. It plays different positions from
the personality side, so it is not a same-position comparison.
For simple events, New % shows the percentage of personality moves with the
event alongside Base %. The arrow shows whether the personality rate is higher
or lower. In A/B tests, B % and A % show the rates on the same positions.
Weighted signals and signed position changes show percentage changes in their
averages instead, not event counts.
For signed values the difference is compared with the magnitude of Base, so a
change from -2 to +1 is +150%. When Base is zero, the personality value is
shown instead since the percentage change is unavailable. For weighted signals,
None means both values are zero. The Base column shows its
event rate or its feature points per 100 moves. These points are normalized
feature scores, not chess points. Small samples and different positions can
make the comparisons misleading. The table groups events, weighted signals and
signed changes separately, with column tips explaining each comparison and
feature tips matching the slider explanations. All nonzero rule weights are
shown, including BinProps from either side of an A/B test. With a learned model,
the table also fills up to eight rows with other basic features that changed most.
Game wins are not a personality score. The comparison is about how the style
changes moves, not whether it beats the neutral engine.
Changing the profile invalidates old results.
Test personality never trains or changes the personality. The export summary identifies
manual rules, a retained learned model, opening memory and learned mistake habits.
The learned model works on top of the slider weights.

For a quick A/B comparison, run a test and choose the bookmark icon,
then change the personality and press the play button to test B. A is a snapshot of the tested
personality and its test results, and B is the current personality. On each position B
plays, A and B choose from the same engine candidates. The table compares those
choices and A/B counts how often they differ. Loss, win rate and style fit show
B's values with arrows comparing them to the saved A test. The colors show
direction, not whether a result is better. These are separate batches against the
unmodified engine, not paired games. Different positions, sample sizes and settings
can affect the comparison. A missing measurement has no arrow. The table's
positions depend on B's game and are not an independent
sample. Results include both profiles and the saved A summary in the JSON. Choose
the filled bookmark to return to the normal test or save a new snapshot.
A lasts until the page is closed or refreshed.
While A is saved, slider markers, colors, snapping and double-click reset use A's
values. If A has no learned model, Learned style uses its usual default.
Clearing A restores the usual defaults without changing the sliders.

BookSmith's Auto-fit personality panel learns from a player's games in a .pgn or
.txt file. It uses the selected player, period and training settings to estimate a
new personality rather than adjusting the
existing one. It does not change the current personality until you apply the
result. Clear discards the result while keeping the games and settings. Stopping
or a failed fit leaves the personality unchanged.
The latest month ranges count back from the player's newest dated game in the file.
Auto-fit defaults to three months, or all time when there are no dated games.

Board positions are analyzed automatically. Style sliders rerank the cached candidates
immediately without a new engine search. Changing Depth starts a new search.
Their help explains the units and
double-clicking restores the slider's reference value. The track is neutral at
that value, red below it and green above it. The colors show direction, not quality.
All rule groups stay visible.
Valid FEN input applies automatically and invalid input leaves the board unchanged.
Left and right arrows undo and replay moves.
The start and flip controls match Opening Books. Profile changes use the existing
workspace storage, while board state and test controls also survive refresh in local
browser settings.

Test personality also reports **Style fit** using the preference scores already
calculated for move selection. At each decision it considers the engine's searched
candidates within the personality's Max loss. The chosen candidate earns a share
of the preference-score range between the least- and most-favored candidate.
The final percentage is total credit divided by the total score range, so
decisions with a larger preference difference contribute more. This is not a
measure of human move quality and does not infer that several moves are equally
good to a human. Similar personality scores receive similar credit. Moves
outside the searched candidate set or Max loss cannot contribute, and positions
with no difference in preference scores are skipped. Scores include slider and
learned-model bias plus any active policy bonus. Learned-habit tests compare
alternatives inside the selected habit category. In A/B tests the arrow compares
the scores from B's and A's separate tests.

## Performance and fitting checks

Auto-fit's **Search** choice offers exact depth fitting, fixed node budgets and
a 250 ms per-position budget. Budgeted results report achieved depth separately
and never call a shallower search depth 18. Their engine recommendation names
the corresponding node or time mode to set in the app. The BookSmith preview
still follows the Depth slider for searched engines. If the training games have
a usable player rating, a budgeted fit also saves an approximate depth from
the rating chart. This depth was not tested during the fit and may not reproduce
the budgeted results. Without a rating, the fit leaves depth unset as before.
Applying the PBIN does not silently rewrite the app's engine or search mode.
Below the personality workbench, a saved fit recommendation keeps the engine,
Elo and relevant search or Fusion settings handy with links to app settings.
Open its setup details to see the full list.
These are the original fit settings, so editing the personality can change the
match. Engine and search settings still need to be chosen in the app.
Fusion's fitted UCI options need Advanced Elo enabled and a running board so
the engine options are available. In Advanced Elo, set Fusion's UCI_Elo and
Enemy_Elo in those options rather than the regular Elo fields. Stockfish fitting
uses unlimited strength. Advanced Elo also uses the engine's MultiPV option
rather than the regular move suggestions setting.

**Match by phase** separates openings, middlegames and endgames. When enough
new middlegame positions exist, those supply the headline rather than familiar
opening memory. These are approximate material and move-count phases, not an
opening-book lookup or tablebase classification.

**Also compare Maia 3 and Fusion** loads the bundled 44 MiB model and checks three nearby
Elo settings on at most 256 new validation positions. Only the selected Elo is
then tested on at most 256 held-out positions. The suggestion uses validation
agreement, never the held-out winner.

After that, Auto-fit also fits a PBIN on top of Maia at the chosen Elo. Maia's
top 16 moves become the candidates, and its move odds count through
`policyWeight`. At 100, the PBIN copies Maia's own preferences, and style
weights can then nudge them. Style weights only stay when they beat plain Maia
on validation games by a clear margin. If Maia plus the PBIN beats the fitted
Stockfish PBIN on validation, Auto-fit applies that one and recommends Maia 3
at that Elo with 16 candidates. The Stockfish numbers stay in the report.
The PBIN still loads on any engine. Engines that don't report move odds just
skip the policy part. Maia's human outcome value is not a searched centipawn
score. Maia candidates share a root estimate rather than separate searched
evaluations, so a PBIN loss cap cannot give them Stockfish tactical safety.
Test personality reports objective loss as **Not measured** for Maia. Use DoppelMaia
when you want to actually train a neural model on someone's games.

The [BinProp benchmark](../../engines/pena-v2/tests/binprop-benchmark.md)
records exact feature and ranking parity, cold timings and warm-cache timings.
Compared with the original code, full cold calculation is now about 14x
faster and personality features with all 30 BinProps about 19x faster, at
about 25 ms for the benchmark's 52 candidates. Selective runtime ranking was
2x to 5x faster than full motif ranking for the checked profiles. These are
separate workloads, not speedups to multiply. Warm lookup speed is not full
calculation speed. The 100x cold target was not reached, and BinProp still costs
roughly 15x to 25x the basic features.

Stockfish remains a CPU engine, as explained in its
[official FAQ](https://official-stockfish.github.io/docs/stockfish-wiki/Stockfish-FAQ.html#can-stockfish-use-my-gpu).
In the browser check, MultiPV 16 at depth 18 took about 3.7 to 4.1 seconds on
the tested positions. A 100,000-node limit took about 68 to 73 ms but reached
depth 8, not depth 18. Stockfish 19 with two threads was slower than the
bundled single-threaded Stockfish 17 on the checked depth-12 positions.
GPU-backed Maia inference and native CUDA training are different workloads,
not equivalent-depth Stockfish acceleration.

What does help is running several Stockfish engines side by side. Auto-fit
now spreads positions over up to 8 engine lanes, based on your CPU cores.
Fixed depth and fresh hash keep the results identical to a single lane. On a
16-core machine, 1,000 positions at depth 10 took 16 s and at depth 14 took
72 s with 15 lanes. In a smaller depth 10 check, 8 lanes ran about 3.4x faster
than one. Depth 18 is still
the slow one. The study script takes `--depth=` and `--lanes=`.

The reusable local study accepts public or user-provided PGNs:

```powershell
node tests\personality-fit-study.mjs games.pgn Player --moves=1200 --evaluation=256 --fit-settings --nodes=100000 --compare-maia --output=report.json
```

Use `--fit-depth` without `--nodes` or `--time` for the rating-led joint depth
search. `--engine`, `--threads` and `--hash` make the engine configuration
explicit. `--board` tries the larger piece-square context model rather than
assuming it is better. The report records the chosen settings, phase counts,
candidate coverage, actual timings and the full exported profile.

An October 2026 development check used 100 public blitz games, 1,200 training
moves and 256 held-out moves. At 100,000 nodes, the fitted PBIN matched 48.0%
overall and 48.5% on 103 new middlegame moves. Validation-selected Maia 3
matched 54.7% overall, 58.3% on those middlegame moves and 62.0% on 79 endgame
moves. That did not reach 60% overall or near-perfect copying.

A later check on a recent public Hikaru sample used 1,500 training moves and
1,000 evaluation moves. Fitted Stockfish at depth 10 matched 50.1% held out.
Maia 3 at Elo 2400 with the PBIN matched 57.4% on 831 held-out moves, with
54.4% on new middlegames and 61.2% on endgames, so Auto-fit picked Maia. Extra
style weights didn't beat plain Maia clearly enough to be kept. Deeper
Stockfish helps a little (52.3% at depth 14), but the PBIN didn't beat plain
depth 10 or 14 on new middlegames. So 60% overall still wasn't reached here.
Maia tops out at 2600, well below this player's rating, and that likely limits
how close it can get.
These are one account's development results, not a universal accuracy claim or
an independent test of Maia's pretraining data. An earlier January 2025 sample
gave Maia 62.5%, but can overlap published pretraining dates and is not used as
evidence of unseen-player copying. The
[Maia-3 project](https://github.com/CSSLab/maia3) describes the intended
human-move prediction task and the limits of its compatibility scores.

### Faster adjustments and engine comparisons

Personality features now have a bounded shared cache keyed by FEN, history,
requested motifs and context mode. Returned features, contexts and SAN
overrides stay isolated from the cache. A/B tests prepare both profiles
together and calculate only their active BinProp motifs. Sliders can reuse
that work rather than rebuilding every candidate's board.

In a follow-up check, all 30 BinProps for 52 candidates took about 26 ms cold.
One hundred repetitions of that same feature request took about 13 ms total,
or 0.13 ms per repetition. That is roughly 200x cheaper for cached adjustments,
not 200x faster cold calculation. Cold BinProp still has no reliable additional
speedup over the previous pass.

Maia comparisons use batches of 32 and reuse full policies and outcome values
across probes, keyed by board, history and both Elo values. WebGPU is used when
available. The bundled model's existing weights are expanded to float32 in
memory for GPU inference using the same converter as DoppelMaia. This avoids
the larger drift of half-precision GPU arithmetic and needs more GPU memory,
but still downloads only the original model. CPU keeps its existing runtime.
On twelve checked positions, CPU batch sizes 8 and 32 gave identical policies.
GPU kept every top choice and stayed within 0.5 percentage points per move and
0.5% total variation per position. These are sampled checks, not exhaustive
floating-point equivalence. GPU inference took 0.48 s versus 0.91 s on CPU at
batch 32, excluding initialization. GPU availability and speed vary by device.
BookSmith reports backend failures. Native Fusion reports a failed GPU startup
and retries on CPU within its existing bounded recovery budget.

For exact-depth fitting, the checkbox also compares 24 native Fusion settings:
Balanced, Aggressive, Solid and Human, each with Stockfish weights 25, 60 and
85 and score windows 50 and 150. It uses Stockfish 18 lite, the selected Maia
Elo, sixteen candidates and the same blend functions as the app. Personal
Variation and Randomness stay at zero to make the comparison reproducible.
Validation picks the engine settings and PBIN pairing, then separate held-out
games check that choice. It does not train a new Fusion neural network.
Fusion's geometric style features also use the shared attack matrices,
with unchanged numeric outputs on the checked corpus. One cold feature check
fell from 19 ms to 5 ms. This is not 100x faster Fusion search.

The refreshed Hikaru check reached **61.6%** agreement on 831 held-out moves,
with **59.8%** on 333 new middlegame moves and **67.4%** on 258 endgame moves.
Validation chose Balanced Fusion, Stockfish Weight 60, Score Window 150,
both Elo values 2400, depth 10 and Max Centipawn Loss 200.
Fitted Stockfish matched 49.1% and Maia with its PBIN matched 57.4%.
The run took about 75 seconds, including 17.5 seconds of policy/comparison work.
This clears 60% overall on this sample, not near-perfect copying or a universal
accuracy target. Fourteen positions used native Maia fallback, which can bypass
Fusion's tactical safety. The report calls those out.

Two weaker-player checks compared Fusion too:

| Public sample | Style cap | Stockfish + PBIN | Maia + PBIN | Fusion + PBIN |
| --- | ---: | ---: | ---: | ---: |
| CDawgVA, 17 blitz games, 150 held-out moves | 1,000 cp | 32.7% | 54.0% | 53.3% |
| xqc, 14 rapid games, 79 held-out moves | 100 cp | 21.5% | 30.4% | 32.9% |

Validation chose Maia for both, even though Fusion did a little better on the
xqc held-out sample. That held-out result never selects the engine. These are
older games and may overlap Maia's training data. They check that weak-player
habits survive the pipeline, not unseen-player generalization or consistent
imitation. Low-rated play remains much harder to predict.

The study accepts `--loss=`, `--maia-provider=wasm` or `webgpu`,
`--maia-batch=` and `--compare-fusion`. Fusion comparisons require exact depth
and the Stockfish 18 lite backend. Auto-fit also shows estimated time left in
the current stage and total elapsed time. It waits for a useful rate and does
not guess the cost of stages that have not started. The timer clears on finish,
failure and cancellation, and its reserved space keeps the panel steady.

### End-to-end speed

`node tests\personality-speed-study.mjs games.pgn Player --output=report.json`
times Test personality batches and a full Auto-fit the way BookSmith runs them.
It accepts `--moves=`, `--evaluation=`, `--fit-depth`, `--maia`, `--skip-fit`
and `--skip-batches`. On a 16-core desktop with 1,200 training moves, depth 5
and 8 Stockfish lanes, the Hikaru sample went like this:

| Step | Before | After |
| --- | ---: | ---: |
| Reading games | 3.7 s | 0.6 s |
| Analyzing moves | 2.5 s | 2.6 s |
| Estimating style | 2.6 s | 1.3 s |
| Learning context | 2.8 s | 1.7 s |
| Whole Auto-fit | 11.8 s | 6.2 s |
| Test personality, 10 games, 4 boards | 2.0 s | 1.2 s |
| Same with BinProp motifs or an A/B test | 2.0 s | 1.4 to 1.5 s |

The held-out match stayed at 41.3% and every test game made the same choices.
Three things made the difference. Reading games and test games count legal
moves with the shared BinProp generator, because chess.js builds SAN for every
move and that took about 0.5 ms per position. Fitting loops now yield only after
about 12 ms of work through a message task, since nested `setTimeout(0)` waits
at least 4 ms each and left long fits mostly idle. Validation also ranks each
position once for both the match count and the log loss.
Analyzing moves is now almost all Stockfish search time. The weaker CDawgVA
sample finished its whole Auto-fit in 1.9 s.

### Handcrafted presets

Queen raider, Pawn storm and Bishop devotee make their preferences easy to spot.
Tal-inspired, Polgar-inspired, Kasparov-inspired, Capablanca-inspired and
Nezhmetdinov-inspired add familiar style directions. They are handcrafted
inspirations, not fitted replicas of those players.

All thirteen presets were checked on 160 real positions at depth 5 with sixteen
Stockfish candidates, Max loss 50 and engine priority 25. Every non-neutral
preset changed at least two choices and improved its own weighted style score.
Exporting, importing and applying the PBIN through app ranking produced zero
choice mismatches. This verifies the intended preference biases and file/runtime
integration, not historical-player fidelity or playing strength.
The reusable check is `node tests\personality-preset-study.mjs games.pgn report.json`.

Presets also get a game-level check with
`node tests\personality-preset-games-study.mjs --output=report.json`.
Each preset goes through a PBIN export and import, then plays 20 Test
personality games at depth 5 against Stockfish with a neutral A on the very
same positions, using Max loss 50 cp and the editor's default Engine priority
of 25. All twelve styled presets passed. Their weighted rules moved the intended
way in 66 of the 69 cases that fired, changing about 10% to 29% of choices for
0.4 to 6.8 cp average loss. Sacrifice-heavy styles need a larger Max loss to
really sacrifice. Each preset took about 2 seconds.

## Learned habits

Real players don't always pick from the best few moves. They slip, blunder and
miss wins, and those slips get more common deeper into the game. So the PGN
estimate also learns how often the player picks each Funneling category (best,
safe, mistake, blunder, missed win, other), split by move number and by how
many knights, bishops, rooks and queens are left. The pieces split helps when
the app joins a game midway and its move count starts low. Together they stand
in for clock pressure, since the live clock isn't readable.

Rates only count categories the position actually offered, so a quiet position
with no blunder on the board doesn't make the player look careful. Sparse
splits lean on the overall rates until they have enough moves. Fitting is a
few dozen milliseconds even for 75,000 moves.

Turn on Follow personality habits in Funneling to use them. If the personality
has a style, best and safe moves share one chance and the style picks between
them. Without learned habits the percentages apply as usual.

Test personality shows the **Include learned mistake rates** checkbox when the current
personality or a saved A/B baseline has learned habits.
It samples the learned categories using the app's selection helper, then ranks
inside that category. Those opted-in mistakes can lie outside the style Max
loss cap. Leave it off for a style-only test. A/B uses shared random draws on
the same candidates. Maia tests skip this extra sampling because Maia's policy
already models human choices. The fitted mistakes stay in the PBIN whichever
engine pairing wins. A/B always compares both profiles on B's selected backend,
not two different engines.

In the personality editor, **Learned rates** shows move-quality choice weights
for the current board. These are not guaranteed move frequencies since only
categories available in a position are sampled. Best and safe combine when a
style is active.

On held-out games, these habits predicted the played category with 6–8% lower
log loss than plain frequencies. The move and pieces split added a little more.

## File format and extensions

PBIN v3 contains the eight-byte `LLYPBIN` magic with a trailing zero, little-endian
version tag `0x0300`, two reserved bytes, a four-byte payload length, UTF-8 JSON
and a trailing CRC32. The checksum detects corruption, not authorship. Files are
limited to 2 MiB and contain no executable formulas.

JSON uses `format: "acas-personality"`, `version: 3`, `name`, `strength`,
`tolerance`, optional `engineWeight` (default 100), optional `policyWeight`
(0?100, default 0), three `phases` and signed `weights` keyed by stable rule IDs.
`policyWeight` only applies when every eligible candidate has a move
probability, such as Maia 3's.
An optional `model` stores a numeric network with `version`, `inputs`, `hidden`
and `weights`. Version one has 121 inputs, version two adds piece-square planes
for 889 inputs. Version three lists its extra rule IDs in `extras`, adds 11
engine rank and gap inputs and can set `board` for piece-square planes.
Hidden width is 4–32, and every
weight is finite and bounded. Validated models are immutable and compiled once.
Optional `modelWeight` defaults to 100. Network and manual rule contributions
share the 50 cp bias limit. No uploaded code is evaluated.
Optional `mistakes` stores learned habits as increasing `moves` and `officers`
bucket edges (up to 12 each) and one row of six category percentages per bucket.
Unknown valid IDs are preserved but inactive. Legacy v1/v2 preferences are
converted approximately with an explicit warning. Their formulas, clock behavior,
color reversal and ECO overrides are not reproduced. Footer multipliers are
applied to matching preferences and retained for future conversion.

To add a rule, give it a permanent ID in `rules.js`, compute its normalized feature
in `moveFeatures`, and test a legal choice that its weight changes. The studio,
fitting, reports and codec consume the registry. Keep existing IDs stable.
The neural input ordering is versioned separately in `contextModel.js`.
Do not change version-one input positions when extending the rule registry.
New rules reach version-three networks by name, so no layout change is needed.
BookSmith workspace backups use version 2 when a personality is included and
continue reading version 1 book-only backups.
