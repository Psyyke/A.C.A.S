# A.C.A.S Design System (`DESIGN.md`)

Ground-truth design specification extracted from `assets/css/home.css`, `assets/css/editorial.css`, `tools/tools.css`, `coach/coach.css`, and `app/gui.css`.

## Aesthetic Direction

Tactile, flat-inked software and chess editorial UI: dark slate-teal ink (`#213a43`) on crisp white/ice surfaces, weighted bottom borders (`border-bottom-width: 4px-5px`) for interactive buttons and framed containers, clean hairline dividers (`#cfdbe0`) for reading layouts, and zero SaaS fluff.

## Color Tokens

### Website & Editorial (`home.css`, `editorial.css`, `tools.css`, `coach.css`)
- **Primary ink & heavy borders:** `#213a43`
- **Body secondary ink:** `#355059`
- **Muted metadata / labels:** `#556f77`, `#5c7780`, `#4f6881`
- **Subtle studio / container border:** `#8da7ad`
- **Hairline divider:** `#cfdbe0`, `#dce5e6`, `#e6eef0`
- **Canvas background:** `#ffffff` (page exterior checkerboard `#c5b8a575`, article fade to `#fcfeff`)
- **Tinted surface / table header / select:** `#f2f7f8`, `#f5f9fa`, `#f6f9fa`
- **Hover tint:** `#ecf3f5`, `#f5f5f5`, `rgb(0 0 0 / 5%)`
- **Link blue:** `rgb(26 114 165)` (inline links in `.markdown-section`)
- **Brand gold (home / install accents only):** `#e3b844`, `#f6d365`, `#d9ac36`, text `#3b2808`
- **Dark footer surface:** `#182a30` (checkerboard accent `#213a43` / `#374e56`, muted text `#b7c8ce`, links `#d7e3e7`)
- **Semantic states:**
  - Positive / good: `#196b47`, `#2e7d32`, highlight row `#f2faf6`
  - Warning / caution: `#d9921e`
  - Danger / blunder / error: `#a62b2b`, `darkred`

### Web App (`/app/gui.css`)
- **Default backdrop base:** `--background-texture-base: #5f8895`
- **Focus / selection ring:** `#5f8895` / `#9bbac4`

## Typography

All fonts are self-hosted in `assets/fonts/`:
- **Display, headings, nav, buttons, table headers:** `"Mona Sans"` (`200 900`, `font-stretch: 75% 125%`)
  - Page `h1`: `35px`, weight `900`, `font-stretch: ultra-expanded`
  - Section `h2`: `21px-22px`, weight `800`
  - Controls / tabs / `thead th`: `13.5px-16px`, weight `700-800`
- **Body prose, tables, numbers, FEN/PGN data:** `"Rubik"`, fallback `"IBM Plex Sans"`, `sans-serif`
  - Enable `font-variant-numeric: tabular-nums` on tables, scores, evals, and Elo figures
  - **No tiny thin faint text:** keep body, captions, metadata, table text, and chart labels bold/medium (`500-700`) and readable (`>= 15px` in UI/captions, `>= 13.5px` in SVG charts, ink `#213a43` or `#2d4953`).
- **Code blocks & inline code:** Inline `:not(pre) > code` uses crisp tinted pills (`#eaf2f5` bg, `#19323b` ink, `600` weight); `<pre><code>` blocks use `#182a30` slate background with bright `#edf4f7` base ink and high-contrast syntax colors.
- **Script accent (reserved strictly for home tagline & PBookSmith `P`):** `"Whisper"`

## Borders, Radii & Elevation

A.C.A.S replaces drop-shadow SaaS elevation with crisp inked borders:
- **Interactive buttons & primary frames:** `border: 2px solid #213a43; border-bottom-width: 5px; border-radius: 5px;`
  - Pressed state: `border-bottom-width: 2px; transform: translateY(3px);`
- **Tool studios, data tables, figures:** `border: 1.5px solid #c5d5db; border-bottom-width: 3px; border-radius: 6px;`
- **Callouts (`.tip`):** `border: 2px solid #213a43; border-left: 5px solid #213a43; border-radius: 5px; padding: 20px;` (`.tip.warning` uses `darkred`)
- **Editorial lists, comparison rows & board diagrams:** Subtle `1px solid #d5e2e6` / `#dce6ea` hairlines (never heavy harsh black separator bars). Chessboard SVGs use sleek thin 2px frames with zero redundant outer CSS double-borders.
- **Blog article headers:** Full-bleed edge-to-edge `.blog-hero-stage` illustration at the top of `.content.has-blog-hero` that fades smoothly into `#fcfeff` right behind the article title.

## Layout & Spacing

- **Outer page container (`main`):** `max-width: 1100px`, `border-left` / `border-right: 3px solid #213a43`, `margin-top: 120px` (collapses to full width below `768px`)
- **Subpage content padding:** `.markdown-section-sub` `padding: 50px clamp(20px, 6vw, 100px)`
- **Sticky header:** `height: 70px`, `padding: 20px`, shrinks when `.is-stuck` (`>= 769px`) to `padding: 5px 20px`, `.acas-logo-main` `20px` with `V2` badge hidden
- **Breakpoints:** `<= 1100px` mobile burger nav, `<= 920px` showcase stack, `<= 768px` compact mobile layout

## Iconography

- **Library:** Self-hosted Bootstrap Icons (`assets/libraries/bootstrap-icons/font/bootstrap-icons.css`). Custom SVGs are reserved strictly for branded tool marks (`BookSmith`, `PBookSmith`, `DoppelMaia`, `EloEye`).
- **Header navigation:** `25px x 25px`, outline icons thickened with `-webkit-text-stroke: 0.45px currentColor` (custom nav SVGs `stroke-width: 2.3`).
- **Page headings (`h1.page-heading`):** Use **solid filled** variants (`bi-*-fill`, full `opacity: 1`, `color: #213a43`, `34px` optical size matching `Mona Sans 900`). Where Bootstrap Icons has no `-fill` glyph (such as `bi-sliders` or `bi-code-square`), apply `-webkit-text-stroke: 0.85px currentColor` so stroke weight matches the filled icons. Never render thin, washed-out outline icons next to heavy `900`-weight headings.
- **No decorative UI emojis:** Never put emojis inside headings, tabs, buttons, or settings labels. Expressive emoticons (`:)`, `( '◡' )`) and occasional human hearts (`♡`, `💖`) in casual copy are fine.

## Visuals, Boards & Charts

- **Chess positions:** Render crisp board visuals using `svg-board-renderer.js` with A.C.A.S BoardDrawer arrows at 50% opacity, or capture genuine A.C.A.S UI screenshots.
- **Charts & graphs:** Real measured data only, styled in A.C.A.S tokens (`#213a43`, `#2c7a5b`, `#d9921e`, `#a62b2b`, `#8da7ad`, `Rubik` labels, `Mona Sans` titles). Never invent fake sparklines or decorative placeholder charts.
- **Asset budget:** Keep repository images tightly optimized (compressed WebP/PNG/SVG, small KB footprint) to stay GitHub Pages friendly.
