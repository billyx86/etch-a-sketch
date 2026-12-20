# etch-a-sketch

A browser version of an [etch-a-sketch](https://en.wikipedia.org/wiki/Etch_A_Sketch):
drag over a board to paint, adjust brush size from 1×1 up to 5×5, switch
between a black pen, an eraser, a random-colour pen and a custom colour
picker, resize the board from 1×1 up to 150×150, undo and redo strokes, clear
the board, and save your drawing as a PNG.

No build step — it's plain HTML/CSS/JS with a tiny `@playwright/test`
dev-dependency for the browser smoke tests.

## Run it

Open `index.html` in a browser, or serve the folder:

```sh
python3 -m http.server 8000
# then visit http://localhost:8000
```

> `index.html` is an ES-module app, so serve it over HTTP rather than opening
> the file directly (browsers block module loading from `file://`).

## How to use

| Control | What it does |
| --- | --- |
| Click + drag on the board | Paints a stroke (mouse, touch or pen) |
| Focus the board, then **← ↑ → ↓** | Move the keyboard cursor (wraps at the edges) |
| **Space** / **Enter** | Paint the brush square centred on the cursor (one undo level) |
| **Ctrl/Cmd+Z** or the **Undo** button | Undo the last stroke (a whole drag is one stroke) |
| **Ctrl+Y**, **Ctrl/Cmd+Shift+Z** or the **Redo** button | Redo the last undone stroke (a new stroke clears the redo stack) |
| **Clear** button | Erase the whole board (one undo level) |
| **Save PNG** button | Download the drawing as `etch-a-sketch-<size>x<size>.png` |
| Black pen button | Black strokes |
| Eraser button | White (erase) strokes |
| Rainbow disc button | Every stroke picks a fresh random HSL colour |
| Colour button + picker | Paints with a custom colour: click the button to reveal the picker, choose any colour — the first pick also selects the tool |
| Grid size slider | Resizes the board 1×1 – 150×150 (keeps the overlapping drawing). Works by mouse or keyboard — focus it, then use **← →** / **Home** / **End** |
| Brush size slider | Sets the square brush width 1×1 – 5×5 cells (default 1×1) for both pointer drags and keyboard clicks; clamped at the board borders. Works by mouse or keyboard — focus it, then use **← →** / **Home** / **End** |

The drawing is saved to `localStorage` automatically, so it survives a page
reload — at any grid size.

## File map

| File | Purpose |
| --- | --- |
| `index.html` | Page structure, the `<canvas id="board">` and toolbar |
| `style.css` | Styling, including the canvas and action buttons |
| `reset.css` | CSS reset |
| `lib.js` | Pure logic: the undoable/redoable grid model, Bresenham line, brush-size expansion, persistence, grid-size validation, colour picker, tool table. No DOM. |
| `script.js` | Rendering + input: the `<canvas>` renderer, pointer/keyboard drawing with brush size, toolbar, Clear/Undo/Save-PNG, resize. Imports `lib.js`. |
| `*.test.js` | Unit tests for `lib.js` — `npm test` runs every `*.test.js` (grid model, brush helpers, SVG export, persistence) |
| `tests/smoke.spec.js` | Playwright browser smoke tests (render, paint, undo, clear, PNG, reload, 150×150 perf) |
| `tests/brush.spec.js` | Playwright E2E tests for the brush-size slider, multi-cell drag strokes, keyboard clicks, and single-step undo/redo |
| `tests/svg.spec.js` | Playwright smoke tests for Save SVG export (button reachability, SVG download, byte-for-byte match with `exportSvg`) |
| `playwright.config.js` | Playwright configuration |

## Tests

```sh
npm test          # unit tests (runs every *.test.js via node --test, stdlib only)
npm run test:e2e  # browser smoke tests (Playwright + Chromium)
```

`npm test` runs every `*.test.js` file at the repo root (and CI runs `npm test`
unchanged, so any new unit-test file is picked up automatically) — covering
the pure logic in `lib.js`: the undoable/redoable grid model, Bresenham lines,
brush helpers, SVG export, and `localStorage` persistence.
`npm run test:e2e` drives the real page in headless Chromium: drag painting,
one-drag-one-undo semantics, Save PNG (it checks the downloaded bytes are a
valid PNG), Save SVG (it verifies the downloaded SVG matches `exportSvg()` byte
for byte), reload persistence, a 150×150 render-perf check, and the grid-size
slider resizing via both keyboard (arrow keys / Home / End) and mouse drag.

Locally, if you already have a Chromium build you can point Playwright at it
instead of downloading one:

```sh
PLAYWRIGHT_CHROMIUM_PATH=/path/to/chrome npx playwright test
```

## Design notes

- `lib.js` deliberately has no DOM access, so the grid maths, line drawing
  and persistence rules are testable without a browser.
- The drawing surface is a single `<canvas>`, not a grid of divs. At 150×150
  the old approach built 22,500 elements with 22,500 event listeners; the
  canvas draws 22,500 `fillRect`s in a few milliseconds and takes only a
  handful of listeners.
- Drawing state is a plain object `{ size, cells, history }`. A drag paints
  cells live for responsiveness but commits **one** history entry on release,
  so "undo" means "undo the whole stroke", not "undo one cell".
- Persistence serialises the grid to `localStorage` under a single key
  (`STORAGE_KEY`, `"etch-a-sketch:grid"` in `lib.js`), validated on load. The saved grid is restored at
  its own size (the slider reflects it); `resizeGrid` does the resampling
  when the size changes, so a drawing outlives both reloads and resizes.
- PNG export rasterises the model to an offscreen canvas (one `fillRect` per
  cell, scaled up 12×) and downloads it, independent of the on-screen canvas
  so the file is always crisp.
- The toolbar is driven by `data-tool` attributes + `aria-pressed`, not inline
  `onclick` handlers, so the markup doesn't depend on script-internal names.
- The grid-size slider listens for `change`, not `click`. A native
  `<input type="range">` operated with the keyboard fires `input` + `change`
  but never `click`, so a `click`-only handler left the board stuck at 16×16
  for keyboard users. `change` fires on every interaction mode (keyboard
  arrows, track clicks, thumb-drag release) yet — unlike `input` — only once
  per committed change, not per pixel while dragging.
