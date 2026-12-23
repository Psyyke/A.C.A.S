Pena Chess Coach Runtime
========================

Pena runs deterministically in the browser with no runtime language model,
no free-text chatbox, and no microphone transcription.

Architecture Overview
---------------------
- board-analysis.js       Deterministic chess.js board analysis: piece safety,
                          pin-aware static exchange checks, win-probability
                          curves, tactical deltas, and endgame helpers.
- position-features.js    Polyglot Zobrist-64 hashing, 32-byte structural
                          fingerprints, and distilled MLP feature evaluators.
- knowledge-loader.js     Lazy loader and fast lookup layer for pre-computed
                          binary/JSON shards under knowledge-pack/.
- chip-engine.js          Direct coaching-action solver, "What if..." move
                          picker, and selective auto-alert evaluator.
- phrase-selector.js      Anti-repetition phrase and paragraph selector across
                          a coaching session.
- slide-director.js       Sentence-level visual slide compiler and playback
                          controller synced to audio and hover events.
- teacher.js              Board arrow and highlight renderer for UniversalBoardDrawer.
- variation.js            Interactive preview board for multi-move lines and demos.
- concept-demos.js        Built-in interactive concept mini-boards.
- game-arc.js             Full-game ply tracker and post-game turning-point review.
- speech.js, zonos.js,    ZONOS3 WebGPU neural TTS (default Finnish Rally English
  zonos-voices.js,        reference codes) with browser speechSynthesis fallback.
  zonos-numbers.js
- service.js              Main app integration, panel UI, adaptive button row,
                          and live board synchronization.
- app-settings.js,        Settings panel registration, preference defaults,
  personalization.js,     and legacy queen* -> pena* config/storage migration.
  preferences.js,
  migrate.js, i18n.js
- binprop-*.js            Shared binary motif/exchange helpers also imported by
                          A.C.A.S Personalities, BookSmith, and Calculation Server.

Directory Layout
----------------
- knowledge-pack/         Pre-computed opening atlas, book vault, distilled ML
                          weights, phrase pack, and archetype paragraph shards.
- vendor/                 ONNX Runtime Web WASM and ZONOS3 WebGPU voice runtime.
- tests/                  Unit and layout tests (including binprop-benchmark.mjs).
