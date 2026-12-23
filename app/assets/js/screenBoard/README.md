# Screenshare

This is the **Screenshare** button on the waiting screen. You share a screen, window or tab, A.C.A.S finds the chess board in it and opens a normal instance for it. No site integration needed, so it also works on sites A.C.A.S doesn't support and on apps outside the browser. A still position image, an ongoing game or a YouTube coaching video is fine. There is no need to show the starting position first.

Keeping up with the visible board comes first. You can skip forward, rewind or follow a commentator through different variations. Recovering a perfect move history comes second.

The button only shows up where the browser can actually share a screen (desktop Chrome, Edge, Firefox and Safari). Most mobile browsers don't have screen sharing yet, so it just stays hidden there. If something goes wrong you get a short toast and the reader stops.

## How it fits together

| File | What it does |
| --- | --- |
| [index.js](./index.js) | Owns browser capture and the worker, separately from the engine instance. |
| [session.js](./session.js) | Shares instance and transport handling between browser and server capture. Keeps revisions monotonic and restarts engines without ending capture. |
| [worker.js](./worker.js) | Runs all the pixel work off the main thread. Takes frames from a `MediaStreamTrackProcessor` when there is one, otherwise pulls them from a hidden video element. |
| [reader.js](./reader.js) | Turns frames into game states. Locks onto a board, keeps checking it's still there, and hands each square to the tracker. |
| [vision.js](./vision.js) | Finds boards. Looks for checkerboard corners (X-corners), groups them into lattices and grows each one with a two-color check. The biggest board wins. |
| [tracker.js](./tracker.js) | Tracks motion per square. Changed tiles can be classified after 12ms of stillness. The game decides separately whether the result is safe to publish. |
| [classifier.js](./classifier.js) | A tiny CNN that labels each 32x32 square as empty, a piece or "unknown" (animation, drag, half faded piece). It runs in a 932 byte WebAssembly SIMD kernel, about 0.2ms per square, with a plain JS fallback for browsers without SIMD. |
| [kernels.js](./kernels.js) | The SIMD kernel, generated from [kernels.wat](../../../../tools/screen-board-lab/kernels.wat). |
| [memory.js](./memory.js) | Learns what the pieces look like on the board you're watching. Once a position is confirmed, its squares become examples, so odd piece styles get trustworthy after a move or two. |
| [game.js](./game.js) | Follows legal moves when they explain the screen, or starts again from the visible FEN after a seek or an unrelated diagram. A small bounded search resolves uncertain piece labels using plausible material. |
| [wideMoves.js](./wideMoves.js) | Checks Capablanca and Grand Chess moves, including king safety. The independent server uses the same rules to check engine replies. |
| [overlay.js](./overlay.js) | Keeps profile and category layers independent, retains stable shape IDs and expires teaching markings. Browser capture includes a board reference, native capture uses its server-owned identity without pixels. |
| [translations.js](./translations.js) | Shares English fallbacks through the app's normal translation helper. All 42 app languages include the controls, toasts and capture-matching statuses. Switching languages updates active controls and instance labels without restarting the capture. |
| [model/](./model) | The trained weights, made by [tools/screen-board-lab](../../../../tools/screen-board-lab) from openly licensed piece sets only. |

## Why it stays calm in fast games

- Both capture paths ask for up to 60 frames per second and cap the long edge at 1920 pixels. Once a board is found, the reader crops its video frame before converting it to a 32x32 tile per square. That avoids converting a whole 4K monitor just to inspect a pawn. Canvas can use available graphics acceleration. The classifier still works on the CPU.
- A confident two-square change takes a short path through the rules engine. A pawn getting all the way from e2 to e4 doesn't need an extra animation wait. If it could still be passing through e3, the usual wait is 72ms. When successive motion frames touch the same tiles but arrive slowly, the wait can grow to 144ms. No new frame is not proof of zero velocity.
- With native screen reading, the server can also use its existing left-button hook on a uniquely located board. Once the pressed square changes, the reader won't publish a piece parked mid-drag. A drag release or click-click placement is a hint for 250ms, scoped to that reader, board bounds, orientation and FEN. When the exact legal move also matches the two squares, two distinct post-release video frames allow a 32ms hold instead. A click never supplies a move or a PGN entry. Browser sharing alone, and servers without the hook, use just the pixels. No mouse path is recorded.
- While following a game, a square that hasn't changed on screen since the last accepted position keeps its piece, whatever the model thinks of it now. Only squares that actually changed can move the game along.
- A tiny sampling shift can change the pixels without changing a piece. Once its artwork is learned, the reader also checks the same visible glyph before treating that square as changed. This uses the existing background-neutral, shift-tolerant comparison, not a new color guess. Captures, missing pieces and different colors or glyphs still need fresh readings. The result is cached until the tile changes or is read again, so a held frame does not keep doing the expensive comparison.
- A piece that just landed only has to be the right color. The legal move already says which piece it is, so a knight that looks a bit like a bishop is fine.
- Any other square the model is at least 80% sure about has to agree with the position. Only the blurry ones get rescued by the legal move search.
- A flat square with no visible piece shape stays empty, even if a last-move highlight resembles a remembered tile. For a piece on a new checker or highlight, the reader compares the artwork inside the square with examples from this board. A doubtful occupied square can get a few slightly shifted looks, all inside the same tile. This also checks disputed piece colors, such as a small dark bishop on a highlight. Those extra color votes only replace the original reading when they agree clearly. Confident reads skip this work.
- If a piece has landed but the opponent's piece is already moving in the latest frame, the reader waits rather than flashing a suggestion for the ply in between. This doesn't add a fixed wait to every move.
- In standard chess, when a few moves fly by between two looks, the reader checks up to three plies. A knight can pass through a square that was empty in both pictures. The search considers those routes too, using occupancy to narrow the legal replies even when the exact glyph is blurry. A search that runs out of budget cannot certify the first line it found. Larger jumps use a settled snapshot instead.
- When one legal multi-move sequence found by the search explains a gap, each move gets its own generated full FEN in the history, including captures, castling rights and en passant. Individual move timings in the gap are unknown, so they aren't guessed.
- Different sequences can reach the same board. When the alternatives agree on the full final FEN but not the missing moves, the final position is kept and the history is marked incomplete instead of inventing moves. If even the final FEN is ambiguous, a settled view becomes a new best-effort starting position. PGN exports start at the latest usable FEN.
- On a midgame join or a seek, two matching last-move highlights can help establish whose turn it is. One must be empty and the piece on the other must be able to make that move. The reader can compare each square with its own earlier colors on a textured board. Conflicting hints are ignored. A king in check can also settle the turn without any highlights. A marked legal double pawn push can recover the en passant square.
- If the board is clear but the turn isn't, the board still appears and the engine starts right away on a best guess. If only one color's pieces just moved, the other side is to move. Otherwise the guess is the bottom player, flipped when that would leave the other king in check. The next move, check or last-move highlight settles it. When the guess was right, the running analysis just keeps going with no restart or blink. In the GUI you can pick **Side to move** to override the guess, or leave it at **?** to use it. Choosing a side doesn't add a move or carry the choice over a seek. Independence mode uses the same guess.
- Hopping between boards, like switching tabs or going from a live game to a video and back, doesn't wipe the first game. The reader remembers the last six games it followed. A board that comes back unchanged gets its turn, castling rights and move record back. If one or two legal moves were played while you were away on a standard board, they're filled in too. When several move orders fit, the final position is kept without picking one, and anything they disagree on, like en passant or the turn, is left open. Independence mode sends `ucinewgame` when it lands on a different board, so old search memory doesn't leak into the new position.
- New positions usually need the same reading twice, 150ms apart, unless every square is confidently read. An uncertain piece or an ambiguous gap gets the same brief confirmation instead of blocking the board forever. Plausible alternatives can rescue a difficult square. Extra rooks, knights, queens or same-color bishops are allowed when enough pawns are missing to explain their promotions.
- On a fresh board, an unfamiliar queen can look like an extra king. If one king is very clear and the other glyph looks different, the reader takes a few slightly shifted looks at that weaker square before trying the position again. This also works on a paused video. It keeps the clear king in place and still rejects genuinely duplicated kings or unresolved artwork.
- An isolated piece changing color or turning into a different kind, with no legal move explaining it, gets 300ms to settle. If the read heals, no false change is reported. If the edit really stays there, the new diagram is still accepted. Normal captures, promotions and larger video jumps do not get this extra delay.
- The start position is recognized by its shape alone (32 pieces on the outer ranks, an empty middle), so it locks even in a piece style the model has never seen.
- Any square that moved since its last read gets read again once it settles, even if the change was tiny. A dark knight landing on a dark square barely changes the pixels, so this matters.
- Squares the model was unsure about are read again every 250ms, and a few others get a quiet recheck in rotation. Motion across multiple squares pauses external drawings before recognition finishes. A geometry update or a late engine reply can't bring back the old arrow during this pause. If a drag is cancelled, a confirmed look at the same board restores its drawings without restarting the engine.
- The board is read through a rect pulled in by about 4% of a square on each side, so labels, clocks and text hugging the board edge don't bleed into the outer squares.
- Before the first position is confirmed, a second crop keeps the exact square boundaries. This avoids the small shifts caused by pulling in the whole board. It can strengthen an unknown square only when both crops favor the same piece and color, without discarding the model's unknown probability. A disputed king color also needs clear opposite-color evidence and a separate, very clear king. The ordinary crop stays in use for piece styles that read better that way. Both browser sharing and appServer use these same checks, including on held frames.
- Things that keep moving forever, like a pulsing check glow, are left out after 600ms so they don't block the rest of the board.
- While following a game, turn, castling and en passant come from the move history. On a midgame join the reader doesn't offer castling just because the king and rook are home. It can still recognize a castle when it actually happens and recover that right for the exported history.
- Linked screen analysis uses the side to move in the captured FEN. **Always my turn** won't reverse it there. Independence mode has its own explicit turn override and own-turn settings, described in the [server guide](../../../../appServer/README.md#independence-mode). Engine and opening-book suggestions are checked against the analyzed position, using standard chess rules or Fairy for a Chess960 or variant profile. An illegal final engine move is discarded and the same position can be retried once.
- **Only own turn** also applies when an engine first loads or settings refresh. With Black at the bottom of the starting board, it waits for White's move instead of suggesting a White opener. The player side comes from orientation, separately from the tracked turn. Explicit **Moves on demand** piece requests still work for either side.
- If opponent or future arrows are enabled, each is checked after the preceding move. A bad reply cuts the line short without hiding a legal first move. Late move and book drawings for an old FEN can't replace the current arrows, even if that move would happen to be legal in both positions.

## Joining mid-game and saving PGN

A settled board is enough to get started, including a photo or a paused video. Board orientation and turn are separate readings. When the turn isn't known yet, the side in the setup FEN is the best guess described above, since FEN requires either `w` or `b`. Show PGN labels that setup with `[ACASTurn "assumed"]`. A later legal move can correct the setup without inventing anything before it. Rewinding reuses known history where possible. Seeking somewhere else starts a new FEN-based segment.

**Show PGN** includes `SetUp` and `FEN` headers when the record starts away from the standard setup. If a later gap cannot be replayed, the export starts again at the latest recovered position. It never fills missing moves with made-up ones. The original move number, earlier castling history and an unseen en passant opportunity cannot be read from pixels, so a mid-game FEN is best effort rather than a recovered official game record.

## Ten-file boards

A 10x8 board is read as Capablanca chess and a 10x10 board as Grand Chess. Both work with browser sharing and server capture. The reader knows their starting layouts, archbishops and chancellors, en passant and promotions. That includes Capablanca's three-file castle and Grand's optional promotions before the last rank, limited to pieces available to return. On an optional promotion rank a pawn gets the usual animation wait rather than an instant arrow for what might still become an archbishop. Seeing a king and rook at home in a midgame diagram does not grant castling rights.

If a piece is hard to tell apart on a different checker color, the reader can compare it with the artwork on the square it just left. A legal move must still explain the change. When two quiet moves pass between frames, four distinct changed squares and a known turn can identify both moves in order. Only the final board is sent for analysis. Other gaps can still become a new diagram without a made-up move. Variant PGN includes the variant name and the FEN where the usable record begins.

## Ghost Script: Draw on screen

Start the local Calculation Server, enable **Ghost Script**, then [**Draw on screen**](https://acaschess.com/app/?shl=ghostScreenOverlay). Screenshare uses the normal external-site drawing settings and profile filters. Hover-only hints carry a `hoverSquare` and the server shows them while its cursor sits on that square. Servers without the `hover` capability get them as hidden shapes. Moves On Demand asks the server for board-square presses (`screenPressControl`) and turns each `screenBoardPress` for the current FEN into a `calculateSpecificMoves` request for that piece, from either side. This needs no userscript, so screen-only mode offers Moves On Demand whenever **Draw on screen** is on.

To let the server capture directly, enable [**Read screen with server**](https://acaschess.com/app/?shl=ghostScreenCapture) in the same panel. It is off by default and needs no browser sharing picker or server confirmation prompt. The server reuses the same `ScreenReader`, classifier, pixel sampling and FEN-based recovery in its isolated capture renderer. It chooses the largest board across displays, shares persistent streams with overlay matching and sends only chess states and board geometry over the local connection, never image crops or screenshots. The GUI reuses the same instance and visual transport as browser Screenshare. Native readings supply their own verified display bounds instead of searching for the board a second time. Windows overlays are excluded from capture while this reader runs.

Browser Screenshare and server-backed reading share Independence mode's thorough
board hunt. While there is no confirmed board, it retries at about 150ms and cycles through
960, 1440 and 1920-pixel search scales, moving past candidates that cannot settle.
The browser worker also pulls quiet or paused captures when the next search is
due, even if the frame timestamp has not changed. Hunting keeps going until a
board is confirmed, then normal cropped tracking takes over.
Independence's five-second dynamic-variable hold belongs to its own engine
runner, not the browser session. The web GUI already sends legally replayable
standard-chess move history to its engines automatically.

In linked mode, switching from board A to B and back starts a fresh search on A even if no piece moved there. The loaded engine can stay open. Turning off external move drawings or **Draw on screen**, or using **Q** to conceal assistance, only hides the output. Reading and analysis keep going. Search settings such as a disabled engine, **Moves on demand** or **Only own turn** still apply.

Unchecking it, disabling Ghost Script, closing its instance or disconnecting the GUI stops native reading. A saved enabled checkbox resumes on reconnect. Only one GUI owns the native reader at a time, and permission or capture errors are shown in the panel. macOS still needs Screen Recording permission. The browser Screenshare button remains available separately.

Sharing a whole monitor, a window and a browser tab all use the same local matching path. The worker sends the board's capture-space rectangle, capture dimensions and a 64x64 RGB reference. The server looks for that board on its local displays and converts the matched edges to desktop coordinates using that display's actual bounds and scale. The GUI's position, browser toolbar and zoom are not used as substitutes for the shared tab's location.

The server keeps desktop video streams in an isolated hidden renderer, not repeated full-resolution thumbnail requests on Electron's UI thread. Active board reading requests up to 60 fps. Matching alone needs just 4 fps. Pixels stay in that renderer. Only the small references and resulting coordinates cross IPC. Once located, boards are monitored through small crops with a little room for movement, and their grid lines keep the coordinates steady. A full-frame check runs every 1.5 seconds or when tracking fails. If a crop fails, the fallback reads the same frozen video frame, not a second screenshot. Matching batches run at most four times per second, independently of drawing updates. This covers 8x8, 10x8 and 10x10 boards without making the server's controls or window movement wait for image processing.

Unchanged arrows keep their IDs and do not move or redraw the native window. A position change clears old arrows, and a hidden overlay is only shown after its replacement frame has painted. Fresh analysis can use recently verified coordinates without waiting for another screen match.

Covering the board pauses drawings without ending capture. Lost boards are searched for about every 150ms at several scales, and returning to the same board preserves its game history. A moved or re-found board needs a settled look before drawings resume. If its position didn't change, the session reuses the result it already has. Metrics, feedback, teaching and move suggestions have separate layers, so a late engine result does not clear unrelated drawings. On Windows, capture-based overlays are excluded from both native and browser capture to avoid reading their own hints.

The restart trigger recreates the Screenshare instance inside the same session, so capture keeps running. While a Screenshare or server reading session runs and the local server is connected, the server listens for the restart and concealment keys globally, and the GUI and userscript skip their own copies of those keys.

The restart trigger, **R** by default, replaces the engine instance without closing the browser capture stream or resetting its recognized position. The concealment trigger, **Q** by default, also works from the GUI. A supporting local server can handle both keyboard triggers across apps. It accepts only two keys for one GUI, rate-limits changes and actions, and sends action names rather than keystrokes. GUI and userscript key triggers are suppressed while native handling is active. Mouse and touch trigger gestures stay page-local.

In independence mode, **R** also drops a stale board lock and forces a full-view
search for the largest supported board. In-flight readings from before the
restart cannot restore the old geometry. Capture stays open and the small game
archive stays available. A confirmed unchanged position starts a fresh search
too, without waiting for someone to move.

Display images are inspected in memory on your computer, not uploaded or saved. On macOS, allow Screen Recording for the Calculation Server. The board must be fully visible on one display. If it is hidden, covered, no longer matches or appears identically in several places, drawings pause rather than guessing. Keep the source board visible and avoid showing an identical copy beside it. The optional X and Y offsets still apply in physical pixels.

Older servers show an update message instead of receiving coordinates they cannot understand. Stopping Screenshare, hiding the board or disconnecting clears the overlay. Native Wayland remains unsupported.

## Limits

- Boards need to be checkered and roughly axis aligned. 3D boards are out.
- Dimensions don't identify the rules of every variant. A same-size custom variant, drops from a pocket and arbitrary fairy pieces aren't covered by this reader. Independence mode needs an engine that advertises the matching wide variant. It won't send the position to a standard-only engine.
- Short positions can be missed between delivered frames. A later legal sequence can recover some of them. Cold acquisition, uncertain diagrams and video seeks take longer than a clean move on a board that is already locked.
- The longer search is bounded, and the screen cannot reveal every unseen move or its exact timing. Different move orders can look identical.
- Best-effort recognition can misidentify unusual pieces. Fully covered or unreadable squares still need a clearer frame, and the engine still needs a usable position with both kings. No starting-position visit is required.
- A legal arrow is legal for the **recognized** position. Pixels in a still image do not prove whose turn it is, who is playing, or whether castling is still allowed. See the [replay and latency results](../../../../tools/screen-board-lab/README.md) for what was actually checked.

## Tests

- `node --test tests/screen-board-game.test.mjs` covers the game, tracker and classifier logic, including the SIMD kernel against the JS fallback.
- `node --test tests/screen-board-browser.test.mjs` runs the real GUI in Chromium with a fake capture, joins at the start and mid-game, checks PGN headers and follows drawing commands through to the local-server payload.
- `node --test tests/screen-overlay.test.mjs tests/engine-position.test.mjs` covers display matching, scaling, ambiguous and hidden boards, async cleanup and PGN suffixes.
- On a Windows desktop, set `ACAS_SCREEN_OVERLAY_SMOKE=1` for the overlay test to also check production Electron capture and native window alignment within two desktop pixels for monitor and tab reference coordinates.
- The bigger accuracy benchmarks live in [tools/screen-board-lab](../../../../tools/screen-board-lab).
