# Screen overlay protocol

The existing loopback WebSocket accepts `screenOverlay` snapshots. Replies use
`{type:"screenOverlayStatus",msg:{supported,message,instanceId?,error?}}`.
Request capabilities with `{type:"screenOverlayCapabilities"}` only when overlay
support is needed. The capability response includes `offsets: true` when physical
pixel offsets are supported. Connections receive no unsolicited overlay status, preserving
legacy engine-list ordering. Animation `start` is Unix wall-clock milliseconds.
Shape IDs are stable within each connection and instance, and shape array order
is SVG back-to-front order within the markings and text layers. Text always renders above
arrows and square highlights, even when those arrive later.
Hidden snapshots clear old shapes without hiding the window. The renderer
paints an empty frame instead, so the window never holds old arrows that a
later snapshot could reveal. A window is shown once, after the renderer confirms
it applied the first visible snapshot, and then it stays up. No hidden-window
screenshot is involved, which matters because some Windows compositors refuse
one with `UnknownVizError`. A replacement invalidates the old render ID, so a
late confirmation for old shapes never shows the window. If rendering throws,
the window hides and shows again only after the next confirmed visible render.
Renderer exceptions are reported back instead of being acknowledged as successful
drawings. Native hide events and renderer reloads invalidate the drawing cache,
so an unchanged snapshot can restore the window. An unresponsive renderer is
removed and recreated when the next snapshot arrives.
Unchanged bounds and shapes do not trigger native moves, show calls or SVG
updates. Disconnects and two seconds without a snapshot destroy windows.
Independent mode refreshes its own window every 250 ms, so it survives while
the board is out of sight and can draw again after a confirmed board reading.
Production startup disables Chromium's native-window visibility animations, so
showing and hiding an overlay does not fade or scale the board markings.
Explicit shape animations, such as a teaching hint's expiry fade, are unchanged.

Snapshots use the existing 512 KiB WebSocket frame limit and permit 8192 shapes, eight animations
per shape, 16 keyframes per animation, and 16 concurrent windows. Shapes are
`arrow`, `rectangle`, or `text` on boards up to 69 by 69. File coordinates use
BoardDrawer's `String.fromCharCode(96 + file)` convention. Geometry must be
finite and the board must lie within the reported viewport. Only drawing
configuration and safe CSS properties/values are accepted; URLs, arbitrary CSS
and other content are never passed to the renderer. Unsupported shape types,
configuration/style fields and animation fields/options reject the snapshot
with an explicit status error instead of being silently dropped. Invalid snapshots hide/remove the
affected overlay. Text is inserted as text, not markup.
Optional shape-level `ariaLabel` and `title` are strings limited to 1024 characters
each. They are applied using SVG `aria-label` and a `title` child with `textContent`,
never markup. Stable IDs can be reused after a board replacement: changed
type/configuration/positions replace the old element.
Snapshots exceeding rendering limits receive an explicit status error. Frames
over the transport limit are rejected by WebSocket with close code 1009 before
the application can read the snapshot.

Chromium placement estimates the viewport origin from outer and inner sizes,
accounting for the different zoom behavior of outer-window and DOM coordinates;
Firefox uses `mozInnerScreenX/Y`. CSS coordinates are converted using reported
DPR and Electron display scaling. Mixed-DPI, browser zoom, unusual window
decorations, fullscreen, and boards crossing displays are best effort.
Optional `offset: {x, y}` values are whole physical pixels from -1000 to 1000.
Positive values move the overlay right and down. Values are converted to display
coordinates and rounded, so scaled displays can have a fraction of a pixel error.
Native Wayland is unsupported. Wayland sessions are conservatively rejected
unless Electron is explicitly started with the X11 ozone platform or hint.
The packaged and development renderers use the same
`userscript-components/UniversalBoardDrawer.js` source.

## Captured boards

### Server-owned capture

The capability response includes `desktopCapture: true` when the server can read
its displays directly. The GUI must explicitly send
`{type:"screenBoardControl",msg:{enabled:true}}` to start, and the same command
with `enabled:false` to stop. A single connection owns the reader. Disconnects,
server shutdown and capture errors stop its loop. Other clients cannot stop it
or reuse its coordinates. No capture starts just from connecting.
Local confirmation is currently disabled. Any connection accepted by the
server's Origin checks can request chess states and board geometry without a
native approval prompt. Origin checks are not client authentication.
The optional approval hook remains available, with pending requests cancelled
on stop or disconnect.

`screenBoardStatus` replies include `active`, optional `locked`, and optional
`error`/`errorCode`. `screenBoardEvent` messages reuse the browser worker's
`state`, `geometry` and `lost` events. The hidden renderer shares the browser
classifier, sampling and game recovery code, selects the largest detected board
across displays and reads board crops between full-view checks.
In a captured `state`, slot 4 is the observed side to move (`w`, `b`, or `null`).
Slot 5 is always a FEN. When slot 4 is `null`, the side in that FEN is a best
guess rather than something the reader saw. Independence mode and the GUI both
analyse that guess right away, so a newly seen board gets a suggestion without
waiting for a move. Treat it as provisional until slot 4 confirms it. A
`resync` can carry a full history when the reader recognizes a board it
followed earlier. A confidence change is significant even if the FEN text is unchanged.
Independence mode marks the four corners of a confirmed board, including when
its turn is unknown. The marks are local to the server. They are not engine
moves, and do not change WebSocket snapshots from the GUI. A lost board or the
conceal shortcut clears both the corners and the moves.
The native reader requests up to 60 fps, including in independence mode. It
allows for time spent reading each frame when scheduling the next one.
Matching for browser overlays alone stays at 4 fps. The capture long edge is
capped at 1920 pixels and results are mapped back to the original display bounds.
Optional `exclusion` in the control message uses the normal validated browser
geometry format. The GUI updates its visible viewport bounds to prevent the
reader from following the GUI's own board. Hidden GUI tabs send `null` instead.
`exclusionSoft: true` marks an unfocused GUI window, which may sit behind the
chess window. Its area then only loses to another visible board instead of being
blocked, so a board in front of it can still be found again.

Geometry carries an opaque `readerId`. Echo it in capture drawing snapshots to
use the owner's fresh display bounds without another matching pass. Bounds
expire after 2.5 seconds and identities change on restart or display switching.
Native geometry has no `reference` image, and native drawing snapshots must not
include one. Only chess states and board geometry leave the capture renderer
for this reader, never desktop pixels or board crops.
The server never accepts client-supplied desktop coordinates on this path.
Windows drawings are excluded from capture while native reading is active.
Capture-based overlay windows are also excluded during browser Screenshare on
Windows, so metrics and arrows cannot feed back into board recognition.

Recognition keeps searching after occlusion. Reacquiring the same board retains
its game and emits a settled `resume` state even when no move occurred. GUI
session revisions stay monotonic across reacquisition and source changes.
Independence mode sends the current FEN, not a PGN. A stopped UCI search is
drained through `bestmove` before starting another. Engine and opening-book
root moves must be legal for that FEN before they can become arrows. An illegal
final reply gets one fresh search on the same board. A second failure leaves
the arrows off until the next position. A terminal position is not retried.
A board that only moved or was re-found at the same size keeps its state, so
drawings follow it instead of blinking out. Capture errors clear bounds and
retry with backoff, up to five seconds apart. Only missing screen permission or
a closed capture host end the session.

### Keyboard triggers

`screenOverlayStatus` capabilities include `shortcuts: true` when supported.
Configure with `{type:"screenShortcutControl",msg:{instanceRestart:"KeyR",
concealAssistance:"KeyQ"}}`. Send an empty `msg` to unregister.
Only those two action names are accepted, with at most two keys globally and
one owning connection. Arbitrary event subscriptions and wildcard keys are
rejected. Changed bindings are rate-limited to once per second, including across
connections. Each action has a 500 ms cooldown and held keys do not repeat.

`screenShortcutStatus` replies contain `active`, `actions`, and optionally
`error` and a bounded retry delay in `retryAfter`. After successful native hook
startup, `screenShortcut` sends only `{action,date}` to the owning connection.
No raw keycodes, typed text or unmatched keyboard events are sent or stored.
Disconnect and server shutdown unregister the keys. Native Wayland is unsupported.
The GUI only registers keys while a Screenshare or server reading session runs,
because a global hook cannot tell when you are typing in another app. While the
server owns an action, the GUI and userscript ignore their own key events for it.

The GUI suppresses duplicate page-local actions only after active confirmation.
It renews a short ownership lease on userscript pages and clears it on disconnect.
Old queued actions are discarded, and the GUI ignores native actions while
editing an input. Browser Screenshare restarts replace only the engine instance,
not the media track, worker or current recognized game.

### Browser capture

Screenshare geometry uses `browser: "capture"`, a capture-space board rectangle,
capture dimensions and a 64x64 RGB reference. The local server enumerates screen
source IDs without thumbnails, then opens persistent desktop video streams in an
isolated, sandboxed hidden renderer. Pixel capture and matching stay there.
Full desktop images never pass through the main process or IPC.

Matching requests are coalesced into one bounded pipeline, at most four batches
per second. All boards share each frame. Cached candidates track their checkerboard
grid lines, including rectangular variants, rather than refitting against moving
pieces. Once found, only padded board regions are read back from video frames,
not the full desktop. A full scan runs every 1.5 seconds or when tracking fails.
The retry uses the same frozen `VideoFrame`, so localization never needs to take
a second screenshot. Frame handles are closed after each batch. Ambiguous or
missing matches pause drawings. Newly received references replace queued ones.
Drawing updates can use bounds verified within the last 500ms while matching
continues, so new engine hints do not wait for a screen capture. Idle capture
streams and their renderer are released after 1.5 seconds without work.

Capture snapshots may include a `positionId` string (1 to 16384 characters).
The GUI sends its current FEN. With this identity and matched display bounds,
the server listens for native left mouse down/up events while drawings are
visible. Two completed clicks on different squares or a drag between squares
clear the move suggestions immediately on release. Shapes marked `persist`
(vision, feedback, teaching and other non-suggestion layers) stay. Hit testing uses the matched board,
not the optional drawing offset, and respects rectangular variant dimensions.
Clicks outside the board, right clicks, same-square deselection, picking up
another piece of the same side and gestures spanning a board move or position
change do not clear drawings.
After a gesture, snapshots and pending matching results for that position
cannot show suggestions again. A new position restores normal drawing. This is
best effort and does not validate whether a move was legal.
The listener is shared and stops when neither eligible drawings nor keyboard
bindings remain. Keyboard listeners are attached only while keys are configured.
Mouse events are never stored. macOS needs Accessibility
permission. Listener load/start errors are logged without disabling vision.
Older snapshots without `positionId` retain vision-only clearing.

### Hover and board presses

Capabilities include `hover: true` and, off native Wayland, `presses: true`.
With `hover`, any shape may carry a `hoverSquare`. The server polls its cursor
while such shapes are visible and only shows them while the cursor is on that
square. Older servers reject the field, so the GUI sends those shapes hidden.

For Moves On Demand the GUI sends `{type:"screenPressControl",msg:{enabled:true}}`
while a Screenshare or server reading session runs, and `enabled:false` to stop.
Each left mouse down on one of that connection's own boards then sends only
`{type:"screenBoardPress",msg:{positionId,square}}` back to it, with an
algebraic square. Nothing else about the mouse leaves the server, and other
connections never get the presses. Disconnects unregister it. A board kept up
just for presses may be sent with `visible: true` and no shapes.

The local server defaults to software rendering for its Electron windows on all
platforms. You can enable GPU acceleration in local server settings and restart
the server to apply it. Electron cannot select this per window, so it affects
both the overlay and the control window. It does not affect the browser,
separately launched engines or the native AI server.

Windows startup also keeps the server's display output in SDR sRGB instead of
automatically following a monitor's HDR or ICC color profile. This applies with
either rendering mode and does not change drawing opacity or the saved GPU
setting. An explicit `--force-color-profile` launch option is respected.

Software rendering and the Windows color-profile safeguard are compatibility
workarounds for intermittent dark external drawings. The original cause has not
been confirmed on an affected machine. A passing screenshot check alone cannot
confirm the fix, especially when opening a screenshot tool makes the issue
disappear.
Non-screenshot Windows pixel reads can check unprotected synthetic windows,
but capture-protected overlays are deliberately omitted from those reads.
Neither that check nor a correct renderer bitmap establishes that an affected
monitor displays the protected overlay at the intended brightness.

The **Solid drawing pixels** setting bypasses partial window alpha. It is on by
default, respects a saved opt-out, is saved as `overlayDither`, and applies right away. Open overlay
windows redraw their current shapes with the new mode, so nothing is recreated
and no board goes blank. The `--overlay-dither` launch switch still works and
keeps the mode on whatever the setting says.
After the overlay has drawn and blended its SVG shapes, a fixed 8 by 8 Bayer
pattern turns the resulting alpha into opaque or clear pixels. The pattern
uses physical pixels and follows display scale changes. An overlap keeps its
mixed color and a teaching fade gradually covers fewer pixels. This costs an
extra paint filter and can make low-opacity details look grainy. No redraw
timer, desktop capture or change to the wire format is needed. The flag travels
only in the server's internal render message, and the filter is installed the
first time the mode is turned on.

## Verification

Independence mode uses the same validated arrow, square and text descriptors for
move filters and board metrics, including Solid drawing pixels. Metric shapes
are persistent during early mouse clearing, but still disappear when the board
is lost or all assistance is concealed. Their calculation is separate from the
native engine's search.

The independence restart key asks the owning desktop reader to rescan. It
invalidates geometry and fences old in-flight readings, keeping capture streams
and bounded game history. The next settled reading, even an identical FEN,
starts analysis again.

On Windows with the appServer Electron runtime installed, `node --test
--test-name-pattern="hidden Electron overlay" tests\screen-overlay.test.mjs`
checks color, coverage, overlaps and clearing in hidden windows using only
synthetic snapshots. It does not start the server or read the desktop.

`tests/screen-overlay-fixture.mjs` executes the current userscript drawer and
render lifecycle, Interface move/drop/Amazons helpers, metric text helpers and
arrow configuration. Those snapshots are validated and submitted to the actual
Electron server by the smoke test.

On Windows, run `$env:ACAS_SCREEN_OVERLAY_SMOKE='1'` followed by
`node --test tests\screen-overlay.test.mjs tests\screen-overlay-integration.test.mjs`
from the repository root. The smoke uses production startup without a test-only
rendering override. It checks default software composition, translucent arrow
and square color/alpha across repeated snapshots and hide/show cycles,
transparent background pixels, click-through configuration, real SVG content,
disconnect and stale cleanup.
It does not physically test mouse passthrough.
Set `ACAS_SCREEN_OVERLAY_GPU=1` as well to run the same check with GPU
acceleration enabled.

For an unpacked build, set `ACAS_SCREEN_OVERLAY_PACKAGED_DIR` to the fresh
`win-unpacked` directory and run `node --test tests\screen-overlay-packaged.test.mjs`.
That test compares packaged drawer bytes and verifies real producer snapshots
render through the packaged binary's WebSocket server.

Set `ACAS_SCREEN_OVERLAY_ALIGNMENT=1` and run
`node --test tests\screen-overlay-alignment.test.mjs` for the opt-in headful
Windows test. An isolated Chromium profile uses a test-only extension to set
actual browser zoom. UI Automation measures only its test board, and Win32
measures the Electron window. On the tested 100%-scaled monitor, errors at
100%, 125% and 80% browser zoom were respectively `(0,0,0,0)`,
`(0,0,0,-1)` and `(0,0,0,0)` pixels for x, y, width and height.
Other display scaling, mixed monitors, Firefox and other OS placement have not
been physically qualified.

The tested current producers retain their legitimate drawing styles. Future
types, configuration fields, CSS properties and animation options are not
automatically supported: validation deliberately uses allowlists to exclude
unsafe content. Extend the validator and focused parity tests when adding
new drawing capabilities.
