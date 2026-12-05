# Local Calculation Server (for A.C.A.S)

Please visit the GitHub for more details: https://github.com/Psyyke/A.C.A.S

This file includes local hosting setup, platform requirements and dependency licenses.

On the first launch, accept the Terms of Service to start the server. Your
acceptance is saved on this computer. Closing the prompt quits the app without
saving acceptance, so the prompt returns on the next launch.

Open **Settings** with the gear beside the connection status and port. Choose any
of the main app's 42 languages or adjust the server text size. These preferences
apply right away and are saved on this computer.
You can also clear the cache here. Until you pick a language, the server simply
follows your system language when it knows it, and English otherwise.
Across the main, engine and Pena settings, hover highlights stay on the control
itself, not its title or the space around it. Label clicks and keyboard focus
still work as usual.

Pick a **Custom Background Image** to put your own picture behind the whole app,
logs and the checkerboard floor included. It is always cropped to fill the window,
and the blur and dimness sliders keep even busy pictures calm. The image stays on
this computer.
The app also has a stationary woven-pixel texture in its backgrounds,
including blurred headers, dialogs and custom pictures. Its darker, softer
stitches stay even from top to bottom without stretching their pixels.
Text stays clean above the texture. This does not depend on Solid drawing
pixels being enabled.

GPU acceleration for the server windows is off by default. You can turn it on
in Settings and restart the server to apply the change. This does not change
GPU use by chess engines or Pena.
On Windows, server colors use SDR sRGB to avoid monitor-dependent color changes
in transparent drawings. This does not change arrow opacity or your GPU setting.
Restart the server after updating to pick up this compatibility safeguard.
Native server-window visibility animations are disabled, so Ghost drawings
appear at their final size and opacity without a fade or zoom. Desktop drawing
windows stay shown once they appear and clear themselves instead of hiding, so
old arrows never flash back and drawings keep working on PCs where Windows
refuses hidden-window screenshots.
If Windows hides an overlay or its renderer reloads, the next current drawing
restores it. Renderer failures are reported and retried rather than leaving a
cached blank window. An empty display list is also rediscovered on retry, so a
temporary capture failure does not leave the board finder stuck.

**Solid drawing pixels** is on by default, with any saved choice kept.
You can change it in Settings and compare right away without opening a
screenshot tool. This mode uses a fine, stationary pattern of solid
and clear pixels instead of translucent pixels. The board stays visible through
the gaps, but fills and thin edges can look grainier. Only desktop drawings
change. Turn it off again to get the usual smooth drawings back. The older
`--overlay-dither` launch flag still works too and keeps the mode on.
This is a compatibility workaround, not a confirmed fix for intermittent dimming
in smooth mode.

When Independence mode finds a board with Solid drawing pixels on, bright aqua
corner brackets mark occupied squares for 1.5 seconds. Short aqua fragments
unfurl together near each corner, slow into clear brackets with a flowing glint,
then curl away in reverse. The motion never pauses in the middle.
The brackets use a chunky pixel grid and the same dithered texture as the heart
and skull effects.
The pieces stay unobscured. There is no sweep
or text. It repeats after the board has been lost for at least 500ms,
not during short tracking gaps, ordinary moves or setting changes.
The highlight stays inside occupied squares and does not delay analysis.
It follows the board as evaluation and output panels appear or change sides.
Independence mode reserves the configured panel slots before the first score
arrives, so showing or clearing an evaluation cannot move the native window
under a running animation. Board coordinates are explicit rather than inferred
from a possibly still-resizing window.
Hiding assistance or switching to smooth drawings clears it right away.

Confirmed checkmate in a game being followed gets a pink pixel heart for a win
or an ivory skull for a loss. The symbol assembles from scattered pixels, rests
briefly, then dissolves in reverse. Results use the observed turn, legal move
history and your selected player side, not engine scores or Always my turn.
They need another 450ms on the same visible board. Duplicate frames and
rewinding the same ending do not replay it. Fresh mate diagrams, board resyncs,
incomplete histories, draws and unproven turns do not trigger them.
Resignations and clock losses cannot be proved from board pixels alone, so
those are not guessed.
Once a result animation is visible, it finishes at its original size and
position. Board updates, lost readings, new results and drawing-mode changes
do not interrupt or restart it.

**Credits & licences** opens a searchable panel for app libraries, fonts,
icons and optional AI downloads. Expand an entry to read its licence or
follow its source links. Chromium notices open as a separate document.
To change the port, save it in Settings. This restarts the server app and stops
running engines, so set the same port in the web GUI to reconnect.

The web app needs server version **1.3.0** or newer. It shows a dismissible update
floaty when an older server connects, including legacy servers that do not report
their version. The warning links to the latest release and appears only once per
page visit. It closes automatically when a compatible server connects.

The window title shows the full release version, like **v1.3.3**. The header logo
keeps the shorter **v1.3** badge.

On Windows and Linux, closing the main window stops the server and its Ghost
overlays too. The Windows `run_dev_loop.bat` can then reopen it after a second.
On macOS, closing the window keeps the app running as usual.

File picker titles use the chosen language, while system-provided controls and
backend diagnostic details may still appear in English.

## Screenshare drawings

For a browser-picker-free setup, open the web GUI's **Ghost Script** panel and
enable **Read screen with server**. Keep the GUI and local server open.
Local confirmation is currently disabled, so there is no server approval prompt.
The server reads the largest visible checkered board across its displays using
the same model, settled-square tracking and mid-game recovery as Screenshare.
It shares the existing hidden capture renderer and persistent display streams.
Once found, the board is read through a crop, with periodic full-view searches.
Pixels and recognition stay off the server's UI thread and on your computer.
The visible GUI viewport is excluded so its own board cannot become the source.
When the GUI window is not focused it may be behind the chess window, so its area
only loses to another board instead of being blocked.
Covering the board pauses drawings but does not stop searching. The reader
checks again every half second while lost and keeps the game history when the
same board returns. Capture failures retry in the background instead of
ending the session.

The checkbox is off by default and applies globally, not per engine profile.
Turn it off, turn Ghost Script off, close the detected instance or disconnect the
GUI to stop reading. A saved enabled checkbox resumes reading when the GUI
reconnects. Only one GUI can own the reader at a time. Errors and missing server
support appear beside the checkbox. No external chess engine is required.
On macOS, allow Screen Recording. Native Wayland is unsupported.

**Draw on screen** remains a separate checkbox. Native readings already know
their display coordinates, so their drawings skip the extra reference-matching
pass. On Windows, Screenshare overlays are excluded from desktop capture,
including browser Screenshare, so the reader does not read its own hints.
Native reading sends only chess states and board geometry to its owning GUI,
never image crops or screenshots. Desktop pixels stay in the capture renderer,
even while a board is covered or disappears.

The web GUI's **Screenshare** feature can use [**Draw on screen** in the Ghost Script settings](https://acaschess.com/app/?shl=ghostScreenOverlay)
for a whole screen, a window or a browser tab. Use a server build that reports
capture matching support. The GUI asks for an update when an older server cannot
position these drawings.

Desktop capture and board matching run in an isolated hidden renderer using
persistent video streams. They do not block the server window or its controls.
Known boards follow their grid lines instead of being rediscovered for every
arrow. Ongoing monitoring reads a padded board crop, with full-frame checks
periodically or after movement. A crop miss reuses the same video frame for the
full-frame retry. Matching runs at most four times per second, separately from drawing
updates, and also handles rectangular variant boards.

While this mode is drawing, the server inspects local display images in memory
to find the board reference supplied by the GUI. Nothing is uploaded or saved.
Keep the entire board visible on one display. Hidden, covered or ambiguous boards
pause the drawings, including identical copies on several displays. On macOS,
allow Screen Recording for the Calculation Server. Native Wayland is unsupported.
Display bounds and scaling come from Electron, not the web GUI window.
The existing optional offsets still use physical pixels.

For Screenshare drawings, two left clicks in different board squares or a
left-button drag between squares clear the current hints as soon as the mouse
is released. A single selection, repeated clicks on the same square and clicks
outside the matched board do not clear them. The server keeps that position's
hints hidden until Screenshare recognizes another position, so delayed analysis
cannot bring the old arrows back. This is a gesture heuristic, not a legality
check. With browser-only capture, an attempted illegal move can leave hints hidden until the position changes.

With native screen reading, including independence mode, the same hook also
helps the reader tell a held piece from a move. Once the pressed square changes,
the reader waits for release and fresh pixels. A matching drop can shorten the
wait on an already clear legal move. The mouse never supplies a position, and
an off-board release doesn't get treated as a move. If a drop leaves the board
unchanged, a fresh settled capture can restore the same suggestion. A timer or
an overlay heartbeat alone can't bring it back.

The listener is shared by matched Screenshare drawings, native reading and
the optional shortcuts. It stays available through brief motion pauses. Only
board-relative press and drop hints go to the local reader. It doesn't poll
the pointer, record its path or send mouse events to the GUI.
It shares its native hook with the optional keyboard triggers below. On macOS,
allow Accessibility for the Calculation Server to enable early clearing.
If the native listener cannot start, the server logs the error and ordinary
vision-based clearing still works.

### Keyboard triggers

When connected for screen drawing, screen reading or external engines, the GUI
can also use the server for the existing restart and concealment keyboard triggers. They work
across desktop apps without a userscript on the focused page. Mouse and touch
trigger gestures stay page-local. Native keys ignore Ctrl, Alt and Meta chords.
Choose your keys with global typing in mind.

One GUI can register at most two keys across the whole server, one for each
action. Binding changes are limited to once per second, actions have a 500 ms
cooldown and holding a key does not repeat it. The server sends only an action
name and its time, never typed text, raw keycodes or unrelated keystrokes.
Stopping or disconnecting unregisters the bindings. macOS needs Accessibility.

While native handling is active, duplicate GUI and userscript key triggers are
ignored. Unsupported servers and unavailable native hooks keep the page-local
fallback. Restarting a Screenshare instance reloads its engines without closing
the capture, so the browser does not ask you to share again.

Rendering layers are independent. Suggestions replace only their own profile
and category, without clearing metrics, feedback or Pena teaching. Complete
snapshots are coalesced before sending, unchanged shapes retain their identity,
and timed teaching markings expire independently.

## Adding engines

Drop one or more local engine executables into the server window, or use
**Add engine binary**. Before checking dropped files, the server asks for
confirmation because the check runs them. Only use files you trust. It sends
`uci` and adds programs that reply with `uciok` within 15 seconds. The check
stops the process afterwards. On Linux and macOS it may add owner execute
permission, just like launching an engine normally.

A failed check does not always mean an engine is incompatible. It might need
extra files or launch options, or take longer to start. You can still add it
with the file picker. Files stay in their original locations.
On Windows, run the server as a normal user. Windows can block drops from
Explorer if the server is running as administrator. Close an elevated server
and start it normally before trying again.

## Independence mode

Want suggestions without the A.C.A.S GUI at all? Turn on **Independence mode**
in the server settings. The server then reads the board from your screen by
itself and draws the engine's moves right on top of it. Nothing is hosted
while it is on. The GUI connection is closed, and the port, **AI** button and
connection status are hidden, since they do nothing in this mode.

Each engine card gets a settings button in the middle. Clicking the card itself
opens that engine and starts it right away. Each opened engine
keeps running until you kill it or turn the mode off. Clicking it again while
it runs just tells you it's already going. To restart it, kill it first. In the settings you
can choose how it searches (depth or nodes, move time, or infinite) and how
many moves it suggests. Below that are the engine's own UCI options, loaded
live from the engine and saved for next time. If you do not pick an engine,
the first one in the library is used.
The server remembers the active engines and reopens them when Independence mode
starts again, including after an app restart. Engines you killed stay stopped.
If you kill every engine, they all stay stopped until you open one again.
Engines opened only to view their settings are not included.

**Display move suggestions** is a saved toggle for each engine. Turn it off to hide
that engine's move hints and stop its move speech without stopping analysis.
Board renderings, evaluation and raw output keep their own settings. Turn it
back on whenever you want the move hints again.

Independence mode starts at depth **10** unless you've saved another depth.
That tells the engine when to stop, not how fast to search. Native engines
run as separate processes. The server doesn't impose a CPU or thread quota.
If your engine offers **Threads**, you can choose how many to use in its UCI
options. The engine keeps its own default unless you change it. Console lines
are displayed in batches so verbose output takes less work to draw. Move
replies don't wait for the console.

**Dynamic settings** work here too. The small curve button beside a supported
setting opens the graph editor with native appServer controls. Each engine keeps its own
curves. Use piece count, move number, your evaluation, material balance or the
opponent's observed move time to change search effort, rendering settings,
toggles, dropdowns and the engine's own options.

If the board disappears briefly or a piece is moving, its live match variables
stay at their last values for up to five seconds instead of dropping out.
The same position returning in that time restores its move count, evaluation
and opponent timing, even if the screen reader starts a fresh record. A proved
legal move also continues the count when that record restarts during movement.
Unrelated positions and longer gaps do not reuse that context. Move Number
follows the observed game history and advances after Black's move. Joining a game midway
cannot reveal moves that happened before the board was first seen, so an
unknown count starts at 1.

With several engines, other engines' matching curves stay visible but dimmed
and read-only. Adding, editing, disabling or removing a line only affects the
engine whose Settings opened the graph. Open another engine's Settings to
change its curves. Comparison curves keep their own engine's numeric limits.
Dropdown choices only offered by another engine stay visible on the graph but cannot
be selected for yours. Options with incompatible value types are not compared.

Add a line, drag its points and choose Step, Linear or Smooth. Toggles and
dropdowns use Step. You can also type point coordinates, pan and zoom, fit the
graph, or expand it to fill the window. Arrow keys move a selected point.
While a point is selected, Add Point is disabled and its trash button stays
available. Click the line or empty graph space to add another point.
Escape leaves the expanded view first, then closes the editor. Edits save
automatically, and a failed save shows an error and reloads the stored curve.
Scroll over the variable tabs to move along them sideways.

The normal input keeps your editable saved default. An outlined dot on its
curve button means a curve is enabled, and a filled dot means it is applying.
Hover or focus the button for its effective value, even beside the settings header.
Curve buttons still work when the saved setting is unavailable, so you can
prepare it for another search mode. Disabling or removing a
line, waiting for a variable, or moving outside its points restores the saved
default. Resetting that engine clears its curves too.

Game-driven values update on confirmed position changes. Evaluation uses the
latest completed primary score from that game, from your side, so a new score
cannot keep restarting its own search. Opponent move time waits for a complete
observed opponent turn. Seeking, switching boards or restarting clears the
old game context.

UCI curves apply between searches and wait for the engine's acknowledgement
before the next search starts. They keep your saved UCI defaults separate and
restore them when a curve stops applying. Options need an advertised default.
Buttons and server-managed MultiPV and variant options keep their existing
controls. Files, colors, move-mix percentages and webhooks keep their ordinary
controls as well.

Dialog buttons share the same text weight as Upload, Backup and Reset settings.
The native graph editor fills the window without a header. Move to the top edge
to reveal its centered exit button, or press Escape. On macOS, Command-period
also closes it. Controls share a row when they fit. Line and Point each keep
their add button and small delete icon joined. As the window narrows,
trailing controls move beside the coordinates below, with the zoom buttons
staying together. Empty-editor guidance hides once these controls wrap.
The line checkbox and label hide together when they do not
fit beside the controls, then return when there is room. In narrow windows,
controls stack inside a short, scrollable toolbar, with zoom and fit sharing
a row and X/Y sharing another, with their labels beside the inputs. The curve
dropdown sits directly below the setting picker. Drag the divider to adjust the toolbar height,
use its arrow keys, or double-click to reset the split.
Dimmed curve buttons open the variable where the existing curve lives.
Live position markers update without rebuilding
the graph, and its opaque woven background keeps software rendering responsive.

**Upload** and **Backup** sit beside Reset settings. A backup
contains that engine's saved defaults, curves and UCI values in a JSON file,
keyed by the executable's SHA-256. Uploading checks the actual binary before
replacing its settings, so a renamed or relocated copy of the same engine works.
A different build needs its own config. Other engines stay untouched.
Books, personalities and webhook addresses stay local and are left unchanged
on import. UCI string options and message templates can contain your own paths
or text, so check the JSON before sharing it.

**Move TTS** reads the suggested move using chess notation, including captures,
castling, promotion and check. It follows the displayed move filters and partial
hints, waits for a stable suggestion and cancels retired suggestions. Hiding
assistance or losing the board stops speech. Voice and speed save per engine.
The app's 42 languages have translated move phrases. Automatic chooses a
matching installed system voice, or you can pick any installed voice yourself
and use Test voice. Picking another supported language uses its translated move phrases
without changing the app language.
If none is available, install a speech voice for that language through your OS
language settings. Availability varies by platform and installed voice packs.
The app does not upload positions to a TTS service. A system voice can use its
own online service, so choose an offline OS voice if you need fully local audio.

The engine gets the current FEN by default. **Send move history**, below Only top
moves in each engine's settings, also sends verified standard-chess moves using
UCI's `position fen ... moves ...` command. It is off by default and can be
controlled with a dynamic curve too. The move list helps engines remember
repetitions and any history-dependent playing style. It is not literal PGN text.
A record starting midgame uses its first known FEN, without guessing earlier
moves. Unreplayable or incomplete history, unsupported variants and a forced
turn that changes the analyzed position use the current FEN instead. Brief
same-position capture interruptions keep the proven move record. Switching
the toggle restarts that engine's search on the current board.

A late reply from the last position
is discarded. If the engine returns an illegal move, the server tries once
more without drawing it. After a second bad reply it waits for the next board.
Four small dark grey brackets with softly rounded corners show where independence
mode has found the board.
Corners without an arrow mean the reader sees the board but has no move to show
yet, for example while the engine thinks or a turn policy suppresses suggestions.
A diagram without turn evidence is analyzed using the reader's best guess.
Losing the board or hiding the drawings clears the corners too.
The short stale-metric grace period only applies while the board is still
visible and its position is settling. Once the reader finds no board, it clears
the analysis overlay without waiting for that grace period.
On a confirmed position,
restarting a search need not blink out an already verified suggestion. A legal
line can stay visible while the engine retries a bad final move for that same FEN.

If the engine exits during a search or its input pipe closes, independence
tries one replacement for the current board. A move-time search also gets a
retry if there is still no final reply three seconds past its requested time.
Depth, node and infinite searches have no fixed wall-clock deadline. A second
failure on the same board waits for a new position or a manual restart. The
server won't make up a move to fill the gap.

Changing an engine option waits for the old search to stop and for the engine
to report ready. Only then is the change saved. The replacement restores
compatible values, not button presses, and asks for no more variations than
the engine advertises. For the connected GUI's **Launch parameters**, quote a
path with spaces, for example `--weights="C:\Chess Models\net.pb"`. Paths go
straight to the executable as arguments, not through a shell. Use a UCI
executable built for your OS and CPU, with any model files and libraries it
needs. A WinBoard-only engine needs its own UCI adapter.

There are a few extras too, just like in the GUI:

- **Arrow opacity** starts at 50%. Adjust it for each engine to make its arrows
  fainter or bolder. Set it to 0% to skip drawing move hints entirely.
- Opening another engine from the library leaves previously opened engines
  running. Each engine follows the board and draws its own suggestions, metrics
  and evaluation with its own settings. Side panels stack beside one another.
  Their Dynamic Settings curves appear together, like separate profiles.
  Selecting an already running engine does not restart its search. Kill still stops an
  engine, and turning Independence mode off stops its engines together.
  Move gestures clear all engines' outdated arrows together, and Hide conceals
  their drawings together.
- **Reset settings** restores the defaults for just this engine, including its UCI options.
  It clears the opening book and personality selections without deleting the files.
  Your global shortcuts and choice of engine stay as they are.
- **Only top moves** waits for the search to finish before drawing.
- **Opening book** takes a Polyglot `.bin` (or `.bin.gz`) or an `.epd` file.
  Book moves show up as white arrows unless you pick another color.
- **Personality** takes a `.pbin` file and reorders the engine's moves to
  play more like that player.
- **Funneling** shows a single move. **Books** picks a book move whenever
  there is one. **All** also picks from the engine's moves using the move
  percentages, and **Prefer book** reaches for the book first.
- **Choose alternative types** splits Alternative into Secondary, Mistake,
  Blunder, Miss and Other, so you can say exactly how often each kind shows up.
  Change any percentage and the others rebalance to keep the total at 100.
- **Follow personality habits** swaps your percentages for the mistake rates
  the personality learned from its games, so it slips up about as often as
  that player did.
- **Colors** let you pick the arrow color for best, secondary, mistake,
  blunder, miss, opponent and book moves.
- **Move detail** works like in the GUI. You can show only the piece to move
  or only where it goes, and keep just captures or just quiet moves.
- **Filter shown pieces** has separate choices for your pieces and the opponent's,
  including other pieces on supported variant boards. It filters hints, not the
  recognized position sent to the engine.
  The two groups stay side by side while the panel has room, accounting for the
  chosen text size. Only very narrow panels stack them.
- **Filled squares** can replace move arrows. Piece-only and destination-only
  hints still reveal just the requested square.
- **Future moves** adds faint dashed arrows for the expected reply and your
  next move after it, the same size as the suggestion they belong to. The
  reply uses the opponent color. It follows the piece filters and stops at the
  first filtered move, and an arrow is never drawn twice. **Only on hover**
  shows them while your cursor is on the suggested piece. This needs arrows
  with full move detail and works in standard chess.
- **Moves On Demand** waits until you click one of your pieces on the real
  board. The server maps the click to a square of the read board and only
  searches that piece's moves. Clicking another piece starts a new search.
- **Only warning moves** hides good moves and books. It requests up to 200
  legal alternatives, within the engine's MultiPV limit, and shows the enabled
  mistake, blunder and miss categories. An engine that reports only its best
  move cannot provide scored alternatives. The server warns instead of making
  up warnings. This mode ignores Funneling.
- **Always my turn** analyzes your side even when the recognized turn is the
  other side. **Reverse side** swaps which color counts as yours without
  rotating the board. **Only own turn** checks the recognized turn first, so
  combining it with Always my turn still suppresses the opponent's positions.
  With both turn restrictions off, either side can get suggestions.
  Forcing a turn clears any en passant opportunity belonging to the other turn.
  A diagram alone cannot prove whose turn it really is.
- Shared board-rendering controls appear directly in **Settings**, above
  **Custom Background Image**, while Independence mode is on. There is no
  dropdown, and no engine needs to be selected or running.
  They include controlled, contested and safe squares,
  dots, capture and long-range lines, knight vision, vision-side selection and
  per-piece evaluations. Their **Enable renderings** switch starts off.
  These layers use one shared analyzer, not the engines in your library, and
  are drawn once even when several engines are running. Their opacity and
  dynamic curves are shared too. Engine evaluation is not a shared curve input.
  On the first load, existing board-vision settings and matching curves move
  from the selected engine, or the first saved engine with board vision enabled.
  Later engine edits, resets and config imports leave the shared controls alone.
  Evaluation bars and raw engine output stay in each engine's settings, with
  their own rendering switch and opacity.
  Metrics run separately from move searches and stale results are discarded.
  During the screen reader's movement pause, previous layers stay for up to two
  seconds. Once the board is confirmed, the last complete layers stay until their
  full replacement is ready, including slower piece evaluations. Partial results
  never briefly remove the remaining labels, and resyncs on the same board keep
  their paint too.
  Move arrows still clear right away. Rendering opacity adjusts these
  layers separately from arrow opacity, with 100% keeping their usual appearance.
  **Evaluation bar** shows the engine's score with a 5 px gap, a thickness of
  24 px and rounded 5 px corners. Score changes get a brief 260ms pixelated
  transition at the black/white boundary, without showing the destination early.
  The bar stays still otherwise, and
  reduced-motion preferences skip the transition. **Evaluation bar side**, below the raw output
  controls, places it on the left, right, top or bottom. Left is the default.
  Previously saved side choices stay as they are.
  The bar spans the board's height or width. White and black follow the
  board orientation. It uses rendering opacity and works in both drawing modes.
  Between moves it keeps the last score until a fresh one arrives, avoiding a
  brief disappearance or a resize of the drawing window.
  **Raw engine output** adds a live UCI response log beside the board.
  Its side selector offers left, bottom or right, with bottom as the default.
  Side panels span the board's height and bottom panels span its width. If the
  evaluation bar uses the same side, the log sits outside it with a 5 px gap.
  The log keeps the latest 40 responses, limits each to 512 characters and wraps
  them using the actual font width to fill the padded area and show the newest
  text. The charcoal panel has softly rounded corners and a subtle outline,
  with the newest response slightly brighter than earlier ones. Faint dotted
  lines separate responses, not their wrapped rows, with no line below the
  last response. Output-only refreshes are batched every 100 ms.
  Its dark background is fully opaque at 100% rendering opacity.
  It respects rendering opacity, concealment and Solid drawing pixels too.
  They use the same shapes in smooth and Solid drawing pixels modes. Dots,
  text and thin lines can look grainier in the latter.
  Knight Vision is the exception in appServer's Solid mode. It uses wide, hollow
  pixel chevrons without shafts, with muted jade for your side and coral for
  the opponent. Smooth mode and browser drawings keep their usual arrows.
  Capture warnings and contested-square flames also use custom shaded pixel
  drops and fire in appServer's Solid mode, instead of system emoji and their
  bright halos. Their positions and rendering opacity stay the same.
  Five extra pixel overlays are available in the shared rendering controls, off by default.
  They require Solid drawing pixels and standard chess or Chess960, and follow
  Vision overlay side and Rendering opacity.
  Clicking a disabled pixel tactic highlights Solid drawing pixels in Settings.
  Its saved value is loaded at startup,
  so enabled pixel drawings do not need an off/on toggle first. The overlays are:
  - **Pins and x-rays** draw broken threads through a blocker, with a small
    filled, outlined clasp. Pins include relative pins to a more valuable piece.
    X-rays show a valuable enemy piece behind your own blocker.
  - **Fork indicators** mark an existing double attack on valuable pieces with
    a fork badge and wide hollow chevrons. Pinned attackers are excluded.
  - **Overloaded defenders** mark pieces whose removal would make at least two
    attacked, valuable friendly pieces lose material in a legal capture exchange.
    Hover over the marked defender to reveal its connections. The overlay still
    passes clicks through, and native cursor polling stops when these links are
    not needed.
  - **Passed-pawn runways** place faint stepping stones ahead of a passed pawn
    and a small crown at promotion. The route stops before any occupied square,
    and blocked routes have no crown.
  - **King escape routes** mark safe adjacent king destinations with open gates.
    Safety is checked after moving or capturing, including newly opened attacks.
  The pin, fork and defender badges use chunky, filled silhouettes and stronger
  opacity to stay clear over pieces and board textures. Rendering opacity still
  applies to all of them.
  New tactical marks assemble over 180ms in four pixel steps. Unchanged marks
  stay still, hover does not replay the effect, and reduced motion skips it.
  The [Independent mode usage guide](../usage/index.html#independent-mode)
  shows the actual icon artwork, explains each hint and includes test FENs.
- **Auto conceal (ms)** hides drawings after the chosen time from starting
  or revealing them, not from the last move. Zero turns it off. A conceal key
  must be enabled so you can bring drawings back.
- **Move time** hands the time to the engine with `go movetime`, so the
  engine keeps its own clock and stops by itself.
- Settings that can't do anything with your current choices fade out until
  they can. Personality and the move percentages need at least two suggested
  moves, for example, and Depth rests while Nodes is above 0. Click a faded
  setting and the one holding it back lights up in soft yellow.
- **Shortcuts** work anywhere on your desktop. **Q** hides the drawings and
  **R** restarts the engine and forces a fresh full-view board search.
  They pause while an appServer window is focused. The Hide key can still bring
  drawings back while the blurred hidden-drawings reminder is showing.
  Restart stays paused. Release a held key before using it after leaving the app.
  No running engine or board movement is needed. Whenever no board is confirmed,
  the reader actively retries even a still screen at several resolutions and
  tries other candidates when a checker pattern cannot produce a valid chess
  position. There is no search timeout. Once a board is confirmed, normal
  lightweight tracking resumes. Already-approved
  capture stays open and remembered games are kept. If capture has stopped,
  the key requests it again through the usual approval flow.
  Click a key to change it, or press Backspace to
  turn it off. If you close the server with the drawings hidden, they stay
  hidden next time. While drawings are hidden, the server window is lightly blurred
  with a centered reminder showing which key brings them back. The reminder
  stays until drawings return and updates if you change the shortcut.
  At startup, the window waits for saved settings, fonts and the reminder
  before appearing, so the cover does not arrive after the rest of the interface.

Green arrows are your best moves and blue ones are the alternatives. Mistakes,
blunders and misses get their own colors wherever they rank. When it is the
other side's turn, red arrows show that side's suggestions unless your turn
settings suppress them. Independence reads regular chess (8x8), Capablanca chess (10x8) and
Grand Chess (10x10). For a ten-file board, pick a UCI engine that lists the
matching variant, such as a compatible Fairy-Stockfish build. With a
standard-only engine you'll see a warning instead of arrows for the wrong
rules. Opening books and personality ranking are for standard chess only.
Pena and feedback tied to a played game still need the connected setup. Turn the
mode off to bring the server back, no restart needed.

### Discord messages

Each engine has an opt-in **Messages** section. Paste a Discord webhook URL,
choose a template and save. **Test webhook** sends an explicit test using those
saved settings. Treat the URL like a password and do not share it.
You can enable messages before adding the URL. No messages are sent until a
valid URL is saved.
Only Discord HTTPS webhook endpoints are accepted, with redirects disabled.
Mentions are disabled in sent messages.

Completed analyses can include the move, recognized and analyzed FEN, engine
statistics and whether the turn was assumed or the drawings were concealed.
Messages are sent when the engine finishes an analysis. The template help lists
the available variables. Engine errors are shown in the server instead.
Add `{rawUci}` to the template to include the latest primary info line and
bestmove. This is not a full engine log and is subject to Discord's message
length limit. Existing `{engineOutput}` templates keep their previous raw UCI
setting, so disabled output is not shared unexpectedly.
The optional board is a text diagram generated from FEN, never a desktop
screenshot. Turning this on shares the chosen chess data with Discord.

Messages use a bounded latest-event queue with a configurable interval of at
least one second between sends. For example, 5000 ms is five seconds. During
that wait, only the latest result is kept and superseded positions are dropped.
Discord rate limits delay later messages. Failed deliveries are reported
without exposing the secret URL and are not automatically resent.
Capture, searches and drawing never wait for the network.

## Pena AI (native GGUF)

One web GUI can open separate engine and Pena connections. The server announces
the first connection and the final disconnect, and only counts engine or board
connections toward the multiple-GUI warning.

Open **AI** beside the server status in the Electron window and press **Download Pena**. The web
GUI has the same button. The server then does everything by itself:

* Picks a pinned official [llama.cpp](https://github.com/ggml-org/llama.cpp/releases)
  build (`b12633`). Windows NVIDIA gets CUDA 13.5 (driver 580+) or CUDA 12.4
  (driver 551+), AMD and Intel get Vulkan, Apple Silicon gets Metal, and
  everything else gets the CPU build. Linux uses Vulkan on every vendor.
* Downloads the runtime and the uncensored Inkling 2 Mini (8.67 GB) into this
  computer's app user-data folder under `pena`, and runs it with no LoRA.
  In local tests the published [Pena chess LoRA](https://huggingface.co/Hakorr/Pena)
  misread piece geometry far more often than Inkling on its own, so it's
  opt-in now. To use it, pick its matching plain base
  (`Inkling-2-Mini-AD-IQ2_M.gguf` from AtomicChat/Inkling-2-Mini-GGUF) and the
  LoRA in **Advanced**. Never pair the LoRA with the uncensored model, since
  the adapter already carries the refusal-removal edit.
  No developer files, Hugging Face account or manually selected
  model paths are needed for the default.
  Existing installs fetch only the changed files. Downloads resume after a
  pause or a dropped connection, and every file is checked against its
  pinned SHA-256 before use.
* Unpacks the runtime, starts it and remembers to start Pena on the next launch.
  Launching never downloads anything by itself.

Errors show up as toasts in the app server and in the web GUI. The web GUI can
only ask for this pinned setup or pause it, never choose files.
**Stop** unloads the model, cancels inference and turns off the automatic start.
Quit cleans up the owned native process; closing the window on macOS leaves the
app running.

### Advanced

**Advanced** lets you run your own **llama-server executable** and GGUF model,
plus an optional GGUF LoRA trained for that exact base model. Custom files are
used when both a runtime and a model are chosen. **Use Pena's download** clears
them again. Context, GPU layers, threads and the backend choice apply to both.
For Pena's download, the backend decides which build gets downloaded (pick
**CPU only** if your GPU driver cannot run it).

**Model** picks what Pena's download runs. Inkling 2 Mini is the default.
Gemma 4 12B (7.38 GB, the uncensored Q4_K_M from
[TrevorJS](https://huggingface.co/TrevorJS/gemma-4-12B-it-uncensored-GGUF))
is a dense model. Its comments come out shorter and plainer, but in our tests
it explained tactics a little less accurately than Inkling, so Inkling stays
the default. Thinking stays off for both,
so neither spends time reasoning before it answers. Each pick downloads once
and stays on disk, so switching back and forth is quick. Gemma isn't trimmed
by the Graphics memory modes, so give it a card with about 10 GB or more,
or lower GPU layers.

**Graphics memory** is Automatic by default, so there's nothing to set up. Pena
asks llama-server how much memory your graphics card has and picks a mode for
Inkling. Cards with 14 GB or more run at full speed with no extra flags. 12, 10, 8
and 6 GB cards keep part of Inkling in system RAM to leave room for ZONOS3,
trading speed for lower VRAM use. The 8 GB mode keeps 20 of its 24 expert blocks in RAM to
leave room for prompt-processing peaks. These are allocation presets, not hard
VRAM limits: larger contexts, custom models/adapters or other GPU applications
can still exhaust memory. If the size can't be read, Pena uses the 8 GB
mode and says so. If llama-server still dies while loading, Pena tries again one
mode smaller and remembers that until the app restarts. You can pick a mode by
hand here too. Other models stay at full speed unless you pick one. The numbers
behind each mode are in `PENA-12GB-PLAN.md`.

For your own build, keep its required libraries beside the executable:

* Windows/Linux NVIDIA: CUDA build plus compatible NVIDIA driver/runtime.
* Windows/Linux AMD (or other supported GPUs): Vulkan build plus working Vulkan
  drivers. Actual device/model support depends on that build.
* macOS: Metal build on supported Apple hardware; select the actual executable,
  not a `.app` bundle. Unix binaries need execute permission. Signing/quarantine
  and library issues must be resolved by the user.
* CPU: select a CPU-compatible executable and **CPU only** (zero GPU layers).

With custom files, **Backend** labels the selected build; it cannot add
CUDA/Vulkan/Metal support to an executable. **Automatic** infers a label only
when its path contains a backend name. Defaults request 99 GPU layers, automatic flash
attention, one inference slot and 8,192 context tokens. Lower context/GPU layers
if memory is insufficient; threads zero uses the runtime default. Native builds
supporting `--flash-attn auto`, `--jinja`, `--offline`, `--no-webui` and
`--log-disable` and `--reasoning-budget` are required. A model's architecture, quantization, chat template
and LoRA must all be supported by the selected build: “GGUF” alone does **not**
guarantee compatibility. No cross-platform/model certification
is implied.

Only the trusted Electron main-frame UI can configure executable/model/adapter
paths via IPC. The native HTTP server binds
`127.0.0.1` on an OS-selected free port, with a private per-launch API key.
Inherited `LLAMA_*` overrides are removed, offline mode is enabled and native
stdout/stderr are discarded. The existing origin-validated WebSocket server
proxies inference; browsers need no native HTTP/CORS access. Allowed origins
are exactly `http://localhost` and `https://acaschess.com`. Origin checks
are not authentication against programs already running on your computer.
Older installed servers need rebuilding or updating before the app on
`https://acaschess.com/app/` can connect. Local development still uses
`http://localhost/A.C.A.S/app/`.

### WebSocket AI protocol

Connect to the existing Calculation Server WebSocket port (default 2800).
Messages use a nonempty string `requestId` (maximum 128 characters):

```js
{type: 'ai', action: 'status', requestId: 'status-1'}
{type: 'ai', action: 'setup', requestId: 'setup-1'}        // download if needed, then start
{type: 'ai', action: 'cancelSetup', requestId: 'setup-2'}  // pause a download
{type: 'ai', action: 'promptInfo', requestId: 'count-1',
 messages: [{role: 'user', content: 'Hello'}],
 chat_template_kwargs: {enable_thinking: false}}
{type: 'ai', action: 'generate', requestId: 'chat-1',
 options: {messages: [{role: 'user', content: 'Hello'}],
           max_tokens: 256, temperature: 0.7,
           chat_template_kwargs: {enable_thinking: false}}}
{type: 'ai', action: 'cancel', requestId: 'chat-1'}
```

Replies have `type: 'ai'`, the matching `requestId`, and:

* `phase: 'status'`: `state`/`status` (`ready`, `loading`, `offline`), `ready`,
  `error`, `model`/`lora` basenames, `context`, `modelInfo` and `capabilities`.
  `setup` adds `installed`, `busy`, `phase` (`checking`, `downloading`,
  `verifying`, `unpacking`, `starting`, `idle`), `progress` (0 to 1),
  `received`/`total` bytes, `downloadBytes` and the last setup `error`.
  State changes are also pushed with `requestId: null`. Bounded GGUF metadata
  inspection identifies architecture/Inkling identity even after renaming the
  model (for example, `atomic-iq2-m.gguf`); `modelInfo.identitySource` distinguishes
  metadata from a filename-only fallback hint. Backend/family detection is not
  proof of runtime support or provenance, and never certifies LoRA compatibility.
* `phase: 'promptInfo'`: `tokens`, `context`; uses native `/apply-template`
  with `add_generation_prompt:true`, then `/tokenize` with `add_special:false`.
  Pass the same messages/template kwargs **and top-level** `reasoning_effort`/
  `reasoning_budget_tokens` as generation. Alternatively pass the identical
  generation `options` object on `promptInfo`. These controls can change the
  rendered prompt even when the messages/kwargs are unchanged. No prompt is returned.
* `phase: 'chunk'`: `chunk` is unchanged parsed OpenAI SSE JSON, including
  reasoning deltas, prompt progress, usage and timings when supplied. Consumers
  must not display/speak `reasoning_content` as the visible answer.
* `phase: 'complete'`: `text` (content deltas only), `finishReason`, optional
  `usage`/`timings`; cancellation returns `cancelled:true`, empty `text`, and
  `finishReason:'cancelled'`. Retain previously received chunks if desired.
* `phase: 'error'`: `error` and `message` contain a human-readable reason.
  Empty visible completions fail with `code:'NO_VISIBLE_ANSWER'`, preserving
  `finishReason`, native `usage` and `timings` when supplied instead of returning
  a misleading successful empty answer.

Generation accepts text-only `system`/`user`/`assistant` messages, `max_tokens`
(or `max_completion_tokens`), `temperature`, `top_p`, `top_k`, `min_p`,
`repeat_penalty`, presence/frequency penalties, `seed`, `stop`,
`chat_template_kwargs`, `reasoning_effort`, `reasoning_budget_tokens` and
`return_progress`, `timings_per_token`, and `stream_options.include_usage`
(default true). `stream`, `model`, `cache_prompt` are tolerated for client
compatibility, but streaming is always on, the Electron-selected model is used,
and prompt caching is off. Reasoning options are forwarded, not simulated;
support depends on the build/template. No arbitrary extra options, file paths,
URLs, tool calls, grammar files, or native launch configuration are accepted.
Output is limited to min(8,192, context) tokens; payloads to 512 KiB, 256 messages
and 450,000 content characters. One generation runs at a time. Cancel uses the
original request ID and produces that request's terminal response; disconnect
aborts all requests owned by that socket. Startup has a three-minute health
timeout and at most three attempts for early native exits/port-bind races.

Native reasoning defaults to a zero-token budget. For metadata-identified
Inkling, a request for no thinking is normalized to its supported template
control (`chat_template_kwargs.reasoning_effort:'none'`); the generic
`enable_thinking:false`/top-level `reasoning_effort` override is removed for that
family to keep the native template effort intact. Standard `inkling2` retains
an explicit zero sampler budget. Only `inkling2_loop` receives 16 tokens of
per-thinking-block headroom even when the client requests zero, matching the
loop variant's no-thinking requirement. No messages/evidence are changed.
`capabilities.noThinkingBudgetTokens` reports the effective zero/16 policy.
The same normalization is applied to
`promptInfo`, including its top-level messages/kwargs schema. Other models'
reasoning parameters are forwarded unchanged.

### AtomicChat loop-model validation

AtomicChat's IQ2_M file uses `inkling2_loop`, not the standard `inkling2`
architecture. A loop-compatible native build is required. Local Windows CUDA
validation successfully loaded this architecture and returned a real greeting.
The native sampler treats `-1` as unlimited and zero as immediately forcing a
thinking-block end; it re-arms for later blocks. Zero is not silently unlimited,
but repeated immediately closed blocks can consume the entire output budget.
The loop-only 16-token headroom avoids that no-answer behavior.

The unchanged Italian development-fixture PCF input had exactly 6,397 native
prompt tokens at context 8,192. With client no-thinking/zero controls normalized
to the loop policy and `max_tokens:512`, raw SSE returned 16 reasoning chunks
(54 characters), then 467 visible chunks (1,198 characters), a final `stop`,
and 490 generated tokens total. Native prefill took 5.97 seconds, generation
8.21 seconds and the WebSocket request 14.19 seconds overall. This is a verified
visible final completion, **not** a universal ten-second latency guarantee or
a coaching-quality study. The fixture used a synthetic test-style search
snapshot; no engine experiment, training change or evidence modification was
performed. Any future LoRA must match the exact base and be verified separately.
No machine-specific runtime is bundled into the app or installer.

Focused native hosting tests (no runtime/model download):
`node --test tests/server-native-ai.test.mjs`.

## Developing / Building

The easiest way to make an installer is the build script for your system. It
grabs a private copy of Node.js into a `.node` folder if yours is missing or too
old, installs the build tools and packages the app into `dist/`. Nothing else
needs to be installed.

* **Windows:** double-click `build.bat`. It asks for admin rights, because the
  packaging tools unpack files that Windows only allows admins to create. You get
  an NSIS installer.
* **macOS:** double-click `build.command`, or run `sh build.sh` in Terminal. You
  get a `.dmg` and a `.zip`.
* **Linux:** run `sh build.sh` in a terminal. You get an AppImage, plus a `.deb`
  when your system has the tools for it.

Each system can only build its own installer, so build the Mac one on a Mac and
the Linux one on Linux.

For development, Node.js 22.12 or newer is required. From the `appServer`
directory, on Windows, macOS, or Linux:

1. `npm ci`
2. `npm start`

On Windows, `run_dev_loop.bat` also starts the development server and restarts
it when it closes. Open it normally rather than from an administrator terminal.
Installed builds need to be rebuilt and reinstalled to include source changes.

`npm run build` also packages for the current system. Windows gets an NSIS
installer, macOS gets a `.dmg` and a `.zip`, and Linux gets an AppImage and a
`.deb`. The other batch files are just Windows shortcuts.

### Platform status

The Electron application targets Windows, macOS, and desktop Linux, not every
operating system. Windows native startup and WebSocket communication are tested
locally. macOS and Linux builds aren't signed or notarized, so macOS may ask you
to allow the app in System Settings the first time. They still need hands-on
testing, so source-level checks aren't a promise that everything works there.

Use an engine binary built for your OS and CPU. Unix engines often have no file
extension; select the executable itself, not a macOS `.app` bundle. Windows
`.bat`/`.cmd` wrappers are not supported. On Unix, the server adds owner execute
permission when needed; OS quarantine, signing, or missing-library errors may
still need to be resolved separately. Always on Top depends on the window manager
(particularly on Linux/Wayland).

On macOS, closing the last window leaves the app and server running; reopening
from the Dock restores the window. Quit the app to stop its engines and server.

With the root development test dependencies installed, run
`node --test tests/server-platform.test.mjs` from the repository root on each OS
to check native Electron startup, WebSocket replies, and window pinning using an
isolated temporary configuration.

In the engine console, the clock button cycles through full timestamps,
seconds and milliseconds, two-digit seconds, and hidden timestamps. The choice
applies to all consoles and is remembered when the server restarts.
In **Settings**, just below Rendering opacity, you can change the console font,
size, font weight and each message color, including timestamps. The font list
includes the bundled IBM Plex Sans, Mona Sans, Rubik and Whisper, generic system
families, and common installed fonts detected on your computer. Automatic keeps
the original Cascadia Code, Consolas and monospace fallback. The color pickers
match the engine settings. Changes apply to existing and new consoles and survive
restarts. Ctrl + scroll over a log still adjusts the same console font size.
Choose a monospaced font if you want the aligned UCI columns to stay lined up.
The header leaves out the engine name to make room for its controls. The name
is still shown in the UCI input and the stop button's tooltip.

The line-format button cycles through wrapped text, horizontal scrolling and
aligned UCI columns. Aligned columns are the default for new preferences.
Fields such as depth, MultiPV and scores line up across responses, while filters
still match the original engine text. Existing wrapping preferences are kept.

The layout button beside the pin appears when there are at least two consoles
and switches between side-by-side and stacked views.
Drag the boundary between two consoles to adjust their shares, or
focus the boundary and use the arrow keys. Each layout keeps its own shares
while the consoles remain open. The layout choice survives restarts.

Hold and drag engine cards to rearrange the library. Their order is saved
without stopping or starting any engines.

The pin button beside the collapse button toggles Always on Top for the current
window. Pinning keeps the Calculation Server above other normal windows until
you unpin it or close the app.

In narrow windows, dragging the panels up until the header disappears also
hides the Add engine, Kill all and Settings panel. An icon-only Settings button
stays beside the pin, leaving more room for logs. Drag back down to restore
the full controls.
When the engine library is hidden in Independence mode, wider console headers
also get an engine settings button. It opens the settings for that log's engine
and stays hidden in tight panes to leave room for the console controls.

The server remembers the window size and maximized state when you close it.

The log-only button beside the pin hides console titles, controls, and command
inputs. Click it again to restore them. It also applies to newly opened consoles.

Running processes and lifecycle notifications show the engine name, site domain,
and profile instead of internal instance IDs. Older web clients without site
metadata show "Unknown site"; update the web GUI and relaunch the engine to show
the domain.

## Warning

This program hosts a local WebSocket server on your computer. While local servers are safer than public ones, please keep in mind that hosting a server is never risk free.

(Licenced with GPLv3, this program comes with ABSOLUTELY NO WARRANTY!)

## Dependencies

The server bundles Electron, electron-store, ws, Bootstrap Icons, Mona Sans,
Rubik, Whisper, IBM Plex Sans and a local copy of UniversalBoardDrawer for
the screen overlay. Production npm dependency notices are collected from the
installed packages on every build. Browser-only chess engines and libraries
are not part of this installer.

Installed copies include `THIRD-PARTY-NOTICES.txt`, the full GPL in `LICENSE`,
Electron and Chromium notices, and the app's matching source and build files
under `source`. Fonts and third-party libraries keep their own licences.

Optional AI setup downloads llama.cpp and the Inkling GGUF separately.
NVIDIA CUDA libraries have proprietary terms. Inkling's original provider
links an acceptable-use policy alongside its Apache-2.0 declaration, which
needs clarification before calling the entire model stack GPL-compatible.

See [the licensing check](LICENSING.md) for verified versions, sources,
attribution requirements and the remaining release checks. No extra font
credit screen is normally needed, but licence notices must accompany copies.

## License

GNU GENERAL PUBLIC LICENSE
Version 3, 29 June 2007

Copyright © 2007 Free Software Foundation, Inc. <https://fsf.org/>

Everyone is permitted to copy and distribute verbatim copies of this license document, but changing it is not allowed.

Preamble
The GNU General Public License is a free, copyleft license for software and other kinds of works.

The licenses for most software and other practical works are designed to take away your freedom to share and change the works. By contrast, the GNU General Public License is intended to guarantee your freedom to share and change all versions of a program--to make sure it remains free software for all its users. We, the Free Software Foundation, use the GNU General Public License for most of our software; it applies also to any other work released this way by its authors. You can apply it to your programs, too.

When we speak of free software, we are referring to freedom, not price. Our General Public Licenses are designed to make sure that you have the freedom to distribute copies of free software (and charge for them if you wish), that you receive source code or can get it if you want it, that you can change the software or use pieces of it in new free programs, and that you know you can do these things.

To protect your rights, we need to prevent others from denying you these rights or asking you to surrender the rights. Therefore, you have certain responsibilities if you distribute copies of the software, or if you modify it: responsibilities to respect the freedom of others.

For example, if you distribute copies of such a program, whether gratis or for a fee, you must pass on to the recipients the same freedoms that you received. You must make sure that they, too, receive or can get the source code. And you must show them these terms so they know their rights.

Developers that use the GNU GPL protect your rights with two steps: (1) assert copyright on the software, and (2) offer you this License giving you legal permission to copy, distribute and/or modify it.

For the developers' and authors' protection, the GPL clearly explains that there is no warranty for this free software. For both users' and authors' sake, the GPL requires that modified versions be marked as changed, so that their problems will not be attributed erroneously to authors of previous versions.

Some devices are designed to deny users access to install or run modified versions of the software inside them, although the manufacturer can do so. This is fundamentally incompatible with the aim of protecting users' freedom to change the software. The systematic pattern of such abuse occurs in the area of products for individuals to use, which is precisely where it is most unacceptable. Therefore, we have designed this version of the GPL to prohibit the practice for those products. If such problems arise substantially in other domains, we stand ready to extend this provision to those domains in future versions of the GPL, as needed to protect the freedom of users.

Finally, every program is threatened constantly by software patents. States should not allow patents to restrict development and use of software on general-purpose computers, but in those that do, we wish to avoid the special danger that patents applied to a free program could make it effectively proprietary. To prevent this, the GPL assures that patents cannot be used to render the program non-free.

The precise terms and conditions for copying, distribution and modification follow.

TERMS AND CONDITIONS
0. Definitions.
“This License” refers to version 3 of the GNU General Public License.

“Copyright” also means copyright-like laws that apply to other kinds of works, such as semiconductor masks.

“The Program” refers to any copyrightable work licensed under this License. Each licensee is addressed as “you”. “Licensees” and “recipients” may be individuals or organizations.

To “modify” a work means to copy from or adapt all or part of the work in a fashion requiring copyright permission, other than the making of an exact copy. The resulting work is called a “modified version” of the earlier work or a work “based on” the earlier work.

A “covered work” means either the unmodified Program or a work based on the Program.

To “propagate” a work means to do anything with it that, without permission, would make you directly or secondarily liable for infringement under applicable copyright law, except executing it on a computer or modifying a private copy. Propagation includes copying, distribution (with or without modification), making available to the public, and in some countries other activities as well.

To “convey” a work means any kind of propagation that enables other parties to make or receive copies. Mere interaction with a user through a computer network, with no transfer of a copy, is not conveying.

An interactive user interface displays “Appropriate Legal Notices” to the extent that it includes a convenient and prominently visible feature that (1) displays an appropriate copyright notice, and (2) tells the user that there is no warranty for the work (except to the extent that warranties are provided), that licensees may convey the work under this License, and how to view a copy of this License. If the interface presents a list of user commands or options, such as a menu, a prominent item in the list meets this criterion.

1. Source Code.
The “source code” for a work means the preferred form of the work for making modifications to it. “Object code” means any non-source form of a work.

A “Standard Interface” means an interface that either is an official standard defined by a recognized standards body, or, in the case of interfaces specified for a particular programming language, one that is widely used among developers working in that language.

The “System Libraries” of an executable work include anything, other than the work as a whole, that (a) is included in the normal form of packaging a Major Component, but which is not part of that Major Component, and (b) serves only to enable use of the work with that Major Component, or to implement a Standard Interface for which an implementation is available to the public in source code form. A “Major Component”, in this context, means a major essential component (kernel, window system, and so on) of the specific operating system (if any) on which the executable work runs, or a compiler used to produce the work, or an object code interpreter used to run it.

The “Corresponding Source” for a work in object code form means all the source code needed to generate, install, and (for an executable work) run the object code and to modify the work, including scripts to control those activities. However, it does not include the work's System Libraries, or general-purpose tools or generally available free programs which are used unmodified in performing those activities but which are not part of the work. For example, Corresponding Source includes interface definition files associated with source files for the work, and the source code for shared libraries and dynamically linked subprograms that the work is specifically designed to require, such as by intimate data communication or control flow between those subprograms and other parts of the work.

The Corresponding Source need not include anything that users can regenerate automatically from other parts of the Corresponding Source.

The Corresponding Source for a work in source code form is that same work.

2. Basic Permissions.
All rights granted under this License are granted for the term of copyright on the Program, and are irrevocable provided the stated conditions are met. This License explicitly affirms your unlimited permission to run the unmodified Program. The output from running a covered work is covered by this License only if the output, given its content, constitutes a covered work. This License acknowledges your rights of fair use or other equivalent, as provided by copyright law.

You may make, run and propagate covered works that you do not convey, without conditions so long as your license otherwise remains in force. You may convey covered works to others for the sole purpose of having them make modifications exclusively for you, or provide you with facilities for running those works, provided that you comply with the terms of this License in conveying all material for which you do not control copyright. Those thus making or running the covered works for you must do so exclusively on your behalf, under your direction and control, on terms that prohibit them from making any copies of your copyrighted material outside their relationship with you.

Conveying under any other circumstances is permitted solely under the conditions stated below. Sublicensing is not allowed; section 10 makes it unnecessary.

3. Protecting Users' Legal Rights From Anti-Circumvention Law.
No covered work shall be deemed part of an effective technological measure under any applicable law fulfilling obligations under article 11 of the WIPO copyright treaty adopted on 20 December 1996, or similar laws prohibiting or restricting circumvention of such measures.

When you convey a covered work, you waive any legal power to forbid circumvention of technological measures to the extent such circumvention is effected by exercising rights under this License with respect to the covered work, and you disclaim any intention to limit operation or modification of the work as a means of enforcing, against the work's users, your or third parties' legal rights to forbid circumvention of technological measures.

4. Conveying Verbatim Copies.
You may convey verbatim copies of the Program's source code as you receive it, in any medium, provided that you conspicuously and appropriately publish on each copy an appropriate copyright notice; keep intact all notices stating that this License and any non-permissive terms added in accord with section 7 apply to the code; keep intact all notices of the absence of any warranty; and give all recipients a copy of this License along with the Program.

You may charge any price or no price for each copy that you convey, and you may offer support or warranty protection for a fee.

5. Conveying Modified Source Versions.
You may convey a work based on the Program, or the modifications to produce it from the Program, in the form of source code under the terms of section 4, provided that you also meet all of these conditions:

a) The work must carry prominent notices stating that you modified it, and giving a relevant date.
b) The work must carry prominent notices stating that it is released under this License and any conditions added under section 7. This requirement modifies the requirement in section 4 to “keep intact all notices”.
c) You must license the entire work, as a whole, under this License to anyone who comes into possession of a copy. This License will therefore apply, along with any applicable section 7 additional terms, to the whole of the work, and all its parts, regardless of how they are packaged. This License gives no permission to license the work in any other way, but it does not invalidate such permission if you have separately received it.
d) If the work has interactive user interfaces, each must display Appropriate Legal Notices; however, if the Program has interactive interfaces that do not display Appropriate Legal Notices, your work need not make them do so.
A compilation of a covered work with other separate and independent works, which are not by their nature extensions of the covered work, and which are not combined with it such as to form a larger program, in or on a volume of a storage or distribution medium, is called an “aggregate” if the compilation and its resulting copyright are not used to limit the access or legal rights of the compilation's users beyond what the individual works permit. Inclusion of a covered work in an aggregate does not cause this License to apply to the other parts of the aggregate.

6. Conveying Non-Source Forms.
You may convey a covered work in object code form under the terms of sections 4 and 5, provided that you also convey the machine-readable Corresponding Source under the terms of this License, in one of these ways:

a) Convey the object code in, or embodied in, a physical product (including a physical distribution medium), accompanied by the Corresponding Source fixed on a durable physical medium customarily used for software interchange.
b) Convey the object code in, or embodied in, a physical product (including a physical distribution medium), accompanied by a written offer, valid for at least three years and valid for as long as you offer spare parts or customer support for that product model, to give anyone who possesses the object code either (1) a copy of the Corresponding Source for all the software in the product that is covered by this License, on a durable physical medium customarily used for software interchange, for a price no more than your reasonable cost of physically performing this conveying of source, or (2) access to copy the Corresponding Source from a network server at no charge.
c) Convey individual copies of the object code with a copy of the written offer to provide the Corresponding Source. This alternative is allowed only occasionally and noncommercially, and only if you received the object code with such an offer, in accord with subsection 6b.
d) Convey the object code by offering access from a designated place (gratis or for a charge), and offer equivalent access to the Corresponding Source in the same way through the same place at no further charge. You need not require recipients to copy the Corresponding Source along with the object code. If the place to copy the object code is a network server, the Corresponding Source may be on a different server (operated by you or a third party) that supports equivalent copying facilities, provided you maintain clear directions next to the object code saying where to find the Corresponding Source. Regardless of what server hosts the Corresponding Source, you remain obligated to ensure that it is available for as long as needed to satisfy these requirements.
e) Convey the object code using peer-to-peer transmission, provided you inform other peers where the object code and Corresponding Source of the work are being offered to the general public at no charge under subsection 6d.
A separable portion of the object code, whose source code is excluded from the Corresponding Source as a System Library, need not be included in conveying the object code work.

A “User Product” is either (1) a “consumer product”, which means any tangible personal property which is normally used for personal, family, or household purposes, or (2) anything designed or sold for incorporation into a dwelling. In determining whether a product is a consumer product, doubtful cases shall be resolved in favor of coverage. For a particular product received by a particular user, “normally used” refers to a typical or common use of that class of product, regardless of the status of the particular user or of the way in which the particular user actually uses, or expects or is expected to use, the product. A product is a consumer product regardless of whether the product has substantial commercial, industrial or non-consumer uses, unless such uses represent the only significant mode of use of the product.

“Installation Information” for a User Product means any methods, procedures, authorization keys, or other information required to install and execute modified versions of a covered work in that User Product from a modified version of its Corresponding Source. The information must suffice to ensure that the continued functioning of the modified object code is in no case prevented or interfered with solely because modification has been made.

If you convey an object code work under this section in, or with, or specifically for use in, a User Product, and the conveying occurs as part of a transaction in which the right of possession and use of the User Product is transferred to the recipient in perpetuity or for a fixed term (regardless of how the transaction is characterized), the Corresponding Source conveyed under this section must be accompanied by the Installation Information. But this requirement does not apply if neither you nor any third party retains the ability to install modified object code on the User Product (for example, the work has been installed in ROM).

The requirement to provide Installation Information does not include a requirement to continue to provide support service, warranty, or updates for a work that has been modified or installed by the recipient, or for the User Product in which it has been modified or installed. Access to a network may be denied when the modification itself materially and adversely affects the operation of the network or violates the rules and protocols for communication across the network.

Corresponding Source conveyed, and Installation Information provided, in accord with this section must be in a format that is publicly documented (and with an implementation available to the public in source code form), and must require no special password or key for unpacking, reading or copying.

7. Additional Terms.
“Additional permissions” are terms that supplement the terms of this License by making exceptions from one or more of its conditions. Additional permissions that are applicable to the entire Program shall be treated as though they were included in this License, to the extent that they are valid under applicable law. If additional permissions apply only to part of the Program, that part may be used separately under those permissions, but the entire Program remains governed by this License without regard to the additional permissions.

When you convey a copy of a covered work, you may at your option remove any additional permissions from that copy, or from any part of it. (Additional permissions may be written to require their own removal in certain cases when you modify the work.) You may place additional permissions on material, added by you to a covered work, for which you have or can give appropriate copyright permission.

Notwithstanding any other provision of this License, for material you add to a covered work, you may (if authorized by the copyright holders of that material) supplement the terms of this License with terms:

a) Disclaiming warranty or limiting liability differently from the terms of sections 15 and 16 of this License; or
b) Requiring preservation of specified reasonable legal notices or author attributions in that material or in the Appropriate Legal Notices displayed by works containing it; or
c) Prohibiting misrepresentation of the origin of that material, or requiring that modified versions of such material be marked in reasonable ways as different from the original version; or
d) Limiting the use for publicity purposes of names of licensors or authors of the material; or
e) Declining to grant rights under trademark law for use of some trade names, trademarks, or service marks; or
f) Requiring indemnification of licensors and authors of that material by anyone who conveys the material (or modified versions of it) with contractual assumptions of liability to the recipient, for any liability that these contractual assumptions directly impose on those licensors and authors.
All other non-permissive additional terms are considered “further restrictions” within the meaning of section 10. If the Program as you received it, or any part of it, contains a notice stating that it is governed by this License along with a term that is a further restriction, you may remove that term. If a license document contains a further restriction but permits relicensing or conveying under this License, you may add to a covered work material governed by the terms of that license document, provided that the further restriction does not survive such relicensing or conveying.

If you add terms to a covered work in accord with this section, you must place, in the relevant source files, a statement of the additional terms that apply to those files, or a notice indicating where to find the applicable terms.

Additional terms, permissive or non-permissive, may be stated in the form of a separately written license, or stated as exceptions; the above requirements apply either way.

8. Termination.
You may not propagate or modify a covered work except as expressly provided under this License. Any attempt otherwise to propagate or modify it is void, and will automatically terminate your rights under this License (including any patent licenses granted under the third paragraph of section 11).

However, if you cease all violation of this License, then your license from a particular copyright holder is reinstated (a) provisionally, unless and until the copyright holder explicitly and finally terminates your license, and (b) permanently, if the copyright holder fails to notify you of the violation by some reasonable means prior to 60 days after the cessation.

Moreover, your license from a particular copyright holder is reinstated permanently if the copyright holder notifies you of the violation by some reasonable means, this is the first time you have received notice of violation of this License (for any work) from that copyright holder, and you cure the violation prior to 30 days after your receipt of the notice.

Termination of your rights under this section does not terminate the licenses of parties who have received copies or rights from you under this License. If your rights have been terminated and not permanently reinstated, you do not qualify to receive new licenses for the same material under section 10.

9. Acceptance Not Required for Having Copies.
You are not required to accept this License in order to receive or run a copy of the Program. Ancillary propagation of a covered work occurring solely as a consequence of using peer-to-peer transmission to receive a copy likewise does not require acceptance. However, nothing other than this License grants you permission to propagate or modify any covered work. These actions infringe copyright if you do not accept this License. Therefore, by modifying or propagating a covered work, you indicate your acceptance of this License to do so.

10. Automatic Licensing of Downstream Recipients.
Each time you convey a covered work, the recipient automatically receives a license from the original licensors, to run, modify and propagate that work, subject to this License. You are not responsible for enforcing compliance by third parties with this License.

An “entity transaction” is a transaction transferring control of an organization, or substantially all assets of one, or subdividing an organization, or merging organizations. If propagation of a covered work results from an entity transaction, each party to that transaction who receives a copy of the work also receives whatever licenses to the work the party's predecessor in interest had or could give under the previous paragraph, plus a right to possession of the Corresponding Source of the work from the predecessor in interest, if the predecessor has it or can get it with reasonable efforts.

You may not impose any further restrictions on the exercise of the rights granted or affirmed under this License. For example, you may not impose a license fee, royalty, or other charge for exercise of rights granted under this License, and you may not initiate litigation (including a cross-claim or counterclaim in a lawsuit) alleging that any patent claim is infringed by making, using, selling, offering for sale, or importing the Program or any portion of it.

11. Patents.
A “contributor” is a copyright holder who authorizes use under this License of the Program or a work on which the Program is based. The work thus licensed is called the contributor's “contributor version”.

A contributor's “essential patent claims” are all patent claims owned or controlled by the contributor, whether already acquired or hereafter acquired, that would be infringed by some manner, permitted by this License, of making, using, or selling its contributor version, but do not include claims that would be infringed only as a consequence of further modification of the contributor version. For purposes of this definition, “control” includes the right to grant patent sublicenses in a manner consistent with the requirements of this License.

Each contributor grants you a non-exclusive, worldwide, royalty-free patent license under the contributor's essential patent claims, to make, use, sell, offer for sale, import and otherwise run, modify and propagate the contents of its contributor version.

In the following three paragraphs, a “patent license” is any express agreement or commitment, however denominated, not to enforce a patent (such as an express permission to practice a patent or covenant not to sue for patent infringement). To “grant” such a patent license to a party means to make such an agreement or commitment not to enforce a patent against the party.

If you convey a covered work, knowingly relying on a patent license, and the Corresponding Source of the work is not available for anyone to copy, free of charge and under the terms of this License, through a publicly available network server or other readily accessible means, then you must either (1) cause the Corresponding Source to be so available, or (2) arrange to deprive yourself of the benefit of the patent license for this particular work, or (3) arrange, in a manner consistent with the requirements of this License, to extend the patent license to downstream recipients. “Knowingly relying” means you have actual knowledge that, but for the patent license, your conveying the covered work in a country, or your recipient's use of the covered work in a country, would infringe one or more identifiable patents in that country that you have reason to believe are valid.

If, pursuant to or in connection with a single transaction or arrangement, you convey, or propagate by procuring conveyance of, a covered work, and grant a patent license to some of the parties receiving the covered work authorizing them to use, propagate, modify or convey a specific copy of the covered work, then the patent license you grant is automatically extended to all recipients of the covered work and works based on it.

A patent license is “discriminatory” if it does not include within the scope of its coverage, prohibits the exercise of, or is conditioned on the non-exercise of one or more of the rights that are specifically granted under this License. You may not convey a covered work if you are a party to an arrangement with a third party that is in the business of distributing software, under which you make payment to the third party based on the extent of your activity of conveying the work, and under which the third party grants, to any of the parties who would receive the covered work from you, a discriminatory patent license (a) in connection with copies of the covered work conveyed by you (or copies made from those copies), or (b) primarily for and in connection with specific products or compilations that contain the covered work, unless you entered into that arrangement, or that patent license was granted, prior to 28 March 2007.

Nothing in this License shall be construed as excluding or limiting any implied license or other defenses to infringement that may otherwise be available to you under applicable patent law.

12. No Surrender of Others' Freedom.
If conditions are imposed on you (whether by court order, agreement or otherwise) that contradict the conditions of this License, they do not excuse you from the conditions of this License. If you cannot convey a covered work so as to satisfy simultaneously your obligations under this License and any other pertinent obligations, then as a consequence you may not convey it at all. For example, if you agree to terms that obligate you to collect a royalty for further conveying from those to whom you convey the Program, the only way you could satisfy both those terms and this License would be to refrain entirely from conveying the Program.

13. Use with the GNU Affero General Public License.
Notwithstanding any other provision of this License, you have permission to link or combine any covered work with a work licensed under version 3 of the GNU Affero General Public License into a single combined work, and to convey the resulting work. The terms of this License will continue to apply to the part which is the covered work, but the special requirements of the GNU Affero General Public License, section 13, concerning interaction through a network will apply to the combination as such.

14. Revised Versions of this License.
The Free Software Foundation may publish revised and/or new versions of the GNU General Public License from time to time. Such new versions will be similar in spirit to the present version, but may differ in detail to address new problems or concerns.

Each version is given a distinguishing version number. If the Program specifies that a certain numbered version of the GNU General Public License “or any later version” applies to it, you have the option of following the terms and conditions either of that numbered version or of any later version published by the Free Software Foundation. If the Program does not specify a version number of the GNU General Public License, you may choose any version ever published by the Free Software Foundation.

If the Program specifies that a proxy can decide which future versions of the GNU General Public License can be used, that proxy's public statement of acceptance of a version permanently authorizes you to choose that version for the Program.

Later license versions may give you additional or different permissions. However, no additional obligations are imposed on any author or copyright holder as a result of your choosing to follow a later version.

15. Disclaimer of Warranty.
THERE IS NO WARRANTY FOR THE PROGRAM, TO THE EXTENT PERMITTED BY APPLICABLE LAW. EXCEPT WHEN OTHERWISE STATED IN WRITING THE COPYRIGHT HOLDERS AND/OR OTHER PARTIES PROVIDE THE PROGRAM “AS IS” WITHOUT WARRANTY OF ANY KIND, EITHER EXPRESSED OR IMPLIED, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE. THE ENTIRE RISK AS TO THE QUALITY AND PERFORMANCE OF THE PROGRAM IS WITH YOU. SHOULD THE PROGRAM PROVE DEFECTIVE, YOU ASSUME THE COST OF ALL NECESSARY SERVICING, REPAIR OR CORRECTION.

16. Limitation of Liability.
IN NO EVENT UNLESS REQUIRED BY APPLICABLE LAW OR AGREED TO IN WRITING WILL ANY COPYRIGHT HOLDER, OR ANY OTHER PARTY WHO MODIFIES AND/OR CONVEYS THE PROGRAM AS PERMITTED ABOVE, BE LIABLE TO YOU FOR DAMAGES, INCLUDING ANY GENERAL, SPECIAL, INCIDENTAL OR CONSEQUENTIAL DAMAGES ARISING OUT OF THE USE OR INABILITY TO USE THE PROGRAM (INCLUDING BUT NOT LIMITED TO LOSS OF DATA OR DATA BEING RENDERED INACCURATE OR LOSSES SUSTAINED BY YOU OR THIRD PARTIES OR A FAILURE OF THE PROGRAM TO OPERATE WITH ANY OTHER PROGRAMS), EVEN IF SUCH HOLDER OR OTHER PARTY HAS BEEN ADVISED OF THE POSSIBILITY OF SUCH DAMAGES.

17. Interpretation of Sections 15 and 16.
If the disclaimer of warranty and limitation of liability provided above cannot be given local legal effect according to their terms, reviewing courts shall apply local law that most closely approximates an absolute waiver of all civil liability in connection with the Program, unless a warranty or assumption of liability accompanies a copy of the Program in return for a fee.

END OF TERMS AND CONDITIONS

How to Apply These Terms to Your New Programs
If you develop a new program, and you want it to be of the greatest possible use to the public, the best way to achieve this is to make it free software which everyone can redistribute and change under these terms.

To do so, attach the following notices to the program. It is safest to attach them to the start of each source file to most effectively state the exclusion of warranty; and each file should have at least the “copyright” line and a pointer to where the full notice is found.

    <one line to give the program's name and a brief idea of what it does.>
    Copyright (C) <year>  <name of author>

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU General Public License for more details.

    You should have received a copy of the GNU General Public License
    along with this program.  If not, see <https://www.gnu.org/licenses/>.
Also add information on how to contact you by electronic and paper mail.

If the program does terminal interaction, make it output a short notice like this when it starts in an interactive mode:

    <program>  Copyright (C) <year>  <name of author>
    This program comes with ABSOLUTELY NO WARRANTY; for details type `show w'.
    This is free software, and you are welcome to redistribute it
    under certain conditions; type `show c' for details.
The hypothetical commands `show w' and `show c' should show the appropriate parts of the General Public License. Of course, your program's commands might be different; for a GUI interface, you would use an “about box”.

You should also get your employer (if you work as a programmer) or school, if any, to sign a “copyright disclaimer” for the program, if necessary. For more information on this, and how to apply and follow the GNU GPL, see <https://www.gnu.org/licenses/>.

The GNU General Public License does not permit incorporating your program into proprietary programs. If your program is a subroutine library, you may consider it more useful to permit linking proprietary applications with the library. If this is what you want to do, use the GNU Lesser General Public License instead of this License. But first, please read <https://www.gnu.org/licenses/why-not-lgpl.html>.
