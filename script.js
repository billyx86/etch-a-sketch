// Rendering layer for the Etch-a-Sketch.
//
// The drawing state is a pure grid model from lib.js; this file owns the
// canvas and all user input. One <canvas> replaces the old grid of up to
// 22,500 divs, which is what makes 150x150 snappy (issue #7) and makes
// persistence trivial (issue #9).

import {
    resolveGridSize,
    resolveBrushSize,
    DEFAULT_EXPORT_SCALE,
    resolveExportScale,
    exportPngFilename,
    TOOLS,
    isToolId,
    toolColor,
    brushCells,
    brushStrokeCells,
    paintBrushCell,
    commitStroke,
    undo,
    redo,
    clearGrid,
    resizeGrid,
    canUndo,
    canRedo,
    loadGrid,
    saveGrid,
    exportSvg,
} from "./lib.js";

const DEFAULT_SIZE = 16;
const DISPLAY_SIZE = 600; // CSS px, matching the old .grid box

const canvas = document.getElementById("board");
const ctx = canvas.getContext("2d");
const undoButton = document.getElementById("undo");
const redoButton = document.getElementById("redo");

let grid = loadGrid(window.localStorage, DEFAULT_SIZE);
let chosenColor = "black";
let brushSize = 1;
let exportScale = DEFAULT_EXPORT_SCALE;
let cursorIndex = 0; // keyboard cursor position within the grid
let hoverIndex = null; // hovered cell index while pointer is over the board
let dragging = false;
let strokeChanges = []; // cells changed so far this drag (first-touched order)
let strokeTouched = new Set(); // indices in strokeChanges (O(1) retracing check)
let strokeIndex = 0;    // last cell the drag has reached

function cellSize() {
    return DISPLAY_SIZE / grid.size;
}

function setupCanvas() {
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = DISPLAY_SIZE * dpr;
    canvas.height = DISPLAY_SIZE * dpr;
    canvas.style.width = `${DISPLAY_SIZE}px`;
    canvas.style.height = `${DISPLAY_SIZE}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function render() {
    const cs = cellSize();
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, DISPLAY_SIZE, DISPLAY_SIZE);
    for (let i = 0; i < grid.cells.length; i++) {
        const color = grid.cells[i];
        if (color === null) continue;
        ctx.fillStyle = color;
        const col = i % grid.size;
        const row = Math.floor(i / grid.size);
        ctx.fillRect(col * cs, row * cs, cs, cs);
    }
    if (canvas === document.activeElement) {
        drawCursor();
    } else if (!dragging && hoverIndex !== null) {
        drawHoverPreview();
    }
}

function drawCursor() {
    const cs = cellSize();
    const col = cursorIndex % grid.size;
    const row = Math.floor(cursorIndex / grid.size);
    ctx.strokeStyle = "#40c4ff";
    ctx.lineWidth = 2;
    ctx.strokeRect(col * cs + 1, row * cs + 1, cs - 2, cs - 2);
}

// Dashed brush-extent hover preview (issue #28), reusing the keyboard cursor
// palette so users can see the brush footprint before clicking.
function drawHoverPreview() {
    const cs = cellSize();
    const cells = brushCells(grid.size, hoverIndex, brushSize);
    ctx.save();
    ctx.strokeStyle = "#40c4ff";
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 2]);
    for (const index of cells) {
        const col = index % grid.size;
        const row = Math.floor(index / grid.size);
        ctx.strokeRect(col * cs + 1, row * cs + 1, cs - 2, cs - 2);
    }
    ctx.restore();
}

function afterChange() {
    render();
    saveGrid(window.localStorage, grid);
    undoButton.disabled = !canUndo(grid);
    redoButton.disabled = !canRedo(grid);
    // The grid size can change on undo (undoing a resize, issue #11), so keep
    // the size label and slider in sync with the model — not only on resize.
    gridSizeText.textContent = `${grid.size}x${grid.size}`;
    modifyGrid.value = String(grid.size);
}

function commitGrid(next) {
    grid = next;
    cursorIndex = 0;
    hoverIndex = null;
    setupCanvas();
    afterChange();
}

// --- pointer drawing ---
//
// A drag paints cells live but only commits ONE undo level, on release:
// every cell records its colour from before the drag began (the model only
// sees the final grid, so the first touch of a cell during the drag is the
// original). That makes "undo" mean "undo the whole stroke".

function eventCell(e) {
    const rect = canvas.getBoundingClientRect();
    const col = Math.floor(((e.clientX - rect.left) / rect.width) * grid.size);
    const row = Math.floor(((e.clientY - rect.top) / rect.height) * grid.size);
    const clampedCol = Math.min(grid.size - 1, Math.max(0, col));
    const clampedRow = Math.min(grid.size - 1, Math.max(0, row));
    return clampedRow * grid.size + clampedCol;
}

function paintStrokeCells(indices) {
    for (const index of indices) {
        const prev = grid.cells[index];
        if (prev !== chosenColor && !strokeTouched.has(index)) {
            grid.cells[index] = chosenColor;
            strokeChanges.push({ index, prev, next: chosenColor });
            strokeTouched.add(index);
        }
    }
}

function extendStroke(cell) {
    paintStrokeCells(brushStrokeCells(grid.size, strokeIndex, cell, brushSize));
    strokeIndex = cell;
    render();
}

canvas.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    dragging = true;
    hoverIndex = null;
    const cell = eventCell(e);
    strokeChanges = [];
    strokeTouched = new Set();
    paintStrokeCells(brushCells(grid.size, cell, brushSize));
    strokeIndex = cell;
    afterChange();
});

canvas.addEventListener("pointermove", (e) => {
    const cell = eventCell(e);
    if (dragging) {
        if (cell === strokeIndex) return;
        extendStroke(cell);
        return;
    }
    if (cell === hoverIndex) return;
    hoverIndex = cell;
    render();
});

function endStroke() {
    if (!dragging) return;
    dragging = false;
    // Commit the whole stroke as ONE undo level, then persist.
    commitStroke(grid, strokeChanges);
    strokeChanges = [];
    strokeTouched = new Set();
    saveGrid(window.localStorage, grid);
    undoButton.disabled = !canUndo(grid);
    redoButton.disabled = !canRedo(grid);
}

for (const stop of ["pointerup", "pointercancel"]) {
    canvas.addEventListener(stop, endStroke);
}

canvas.addEventListener("pointerleave", () => {
    endStroke();
    if (hoverIndex !== null) {
        hoverIndex = null;
        render();
    }
});

// --- keyboard drawing (unchanged contract: arrows + Space/Enter) ---

function paintCursor() {
    paintBrushCell(grid, cursorIndex, brushSize, chosenColor);
    afterChange();
}

function showCursor() {
    if (!dragging) render();
}

canvas.addEventListener("focus", showCursor);
canvas.addEventListener("blur", render);

canvas.addEventListener("keydown", function (event) {
    const cols = grid.size;
    let row = Math.floor(cursorIndex / cols);
    let col = cursorIndex % cols;
    switch (event.key) {
        case "ArrowUp": row = (row - 1 + grid.size) % grid.size; break;
        case "ArrowDown": row = (row + 1) % grid.size; break;
        case "ArrowLeft": col = (col - 1 + cols) % cols; break;
        case "ArrowRight": col = (col + 1) % cols; break;
        case " ":
        case "Enter":
            paintCursor();
            event.preventDefault();
            return;
        case "z":
        case "Z":
            if (event.ctrlKey || event.metaKey) {
                event.preventDefault();
                // Ctrl/Cmd+Shift+Z is the conventional redo chord on macOS;
                // plain Ctrl+Z stays undo. (issue #21)
                doRedoOrUndo(event);
                return;
            }
            break;
        case "y":
        case "Y":
            if (event.ctrlKey || event.metaKey) {
                event.preventDefault();
                doRedo();
                return;
            }
            break;
        default:
            return;
    }
    event.preventDefault();
    cursorIndex = row * cols + col;
    showCursor();
});

// --- toolbar ---

const customColorInput = document.getElementById("custom-color");

function selectTool(id, button) {
    if (!isToolId(id)) return;
    chosenColor = toolColor(id, customColorInput.value);
    for (const b of document.querySelectorAll(".tool-button")) {
        b.setAttribute("aria-pressed", String(b === button));
    }
    // The Colour tool's swatch mirrors whatever the picker currently holds.
    customColorInput.hidden = id !== TOOLS.custom.id;
    customColorInput.setAttribute("aria-hidden", String(id !== TOOLS.custom.id));
}

const toolButtons = document.querySelectorAll(".tool-button");
// Initial state: black pen selected (chosenColor is already "black").
for (const button of toolButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.tool === TOOLS.black.id));
    const id = button.dataset.tool;
    button.addEventListener("click", () => selectTool(id, button));
}

// The Colour picker IS the custom tool: picking a colour selects it and
// immediately paints with it, so the user never has to click twice.
customColorInput.addEventListener("input", () => {
    if (!isToolId(TOOLS.custom.id)) return;
    chosenColor = toolColor(TOOLS.custom.id, customColorInput.value);
    for (const b of document.querySelectorAll(".tool-button")) {
        b.setAttribute("aria-pressed", String(b.dataset.tool === TOOLS.custom.id));
    }
});

// --- Clear / Undo (issue #8) ---

function doClear() {
    clearGrid(grid);
    afterChange();
}

function doUndo() {
    undo(grid);
    afterChange();
}

function doRedo() {
    redo(grid);
    afterChange();
}

// Plain Ctrl+Z undoes; the Shift modifier turns it into redo (the macOS
// convention). Ctrl+Y is the Windows convention and is handled separately.
function doRedoOrUndo(event) {
    if (event.shiftKey) doRedo();
    else doUndo();
}

// --- Save as PNG (issue #9, #29) ---
//
// Rasterise the model to an offscreen canvas (one fillRect per cell, scaled
// by `exportScale`) and download it. Independent of the on-screen canvas, so
// the export is always crisp regardless of devicePixelRatio.
function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
}

function exportPng() {
    const size = grid.size;
    const off = document.createElement("canvas");
    off.width = size * exportScale;
    off.height = size * exportScale;
    const octx = off.getContext("2d");
    octx.fillStyle = "white";
    octx.fillRect(0, 0, off.width, off.height);
    for (let i = 0; i < size * size; i++) {
        const color = grid.cells[i];
        if (color === null) continue;
        octx.fillStyle = color;
        octx.fillRect((i % size) * exportScale,
            Math.floor(i / size) * exportScale,
            exportScale, exportScale);
    }
    off.toBlob((blob) => {
        if (!blob) return;
        downloadBlob(blob, exportPngFilename(size, exportScale));
    }, "image/png");
}

// --- Save as SVG (issue #27, #29) ---

function saveSvg() {
    const size = grid.size;
    const svg = exportSvg(size, grid.cells, exportScale);
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    downloadBlob(blob, `etch-a-sketch-${size}x${size}.svg`);
}

document.getElementById("clear").addEventListener("click", doClear);
undoButton.addEventListener("click", doUndo);
redoButton.addEventListener("click", doRedo);
document.getElementById("export").addEventListener("click", exportPng);
document.getElementById("export-svg").addEventListener("click", saveSvg);

// --- grid size ---

const modifyGrid = document.getElementById("modify-grid");
const gridSizeText = document.getElementById("grid-size-text");

modifyGrid.value = String(grid.size);
gridSizeText.textContent = `${grid.size}x${grid.size}`;

// `change` rather than `click`: a range slider fires `change` on EVERY
// interaction mode (keyboard arrows, track clicks, and thumb-drag release),
// but a keyboard-only interaction fires NO `click` at all, which left the
// board stuck at 16x16 for keyboard users. `change` also avoids the
// per-pixel `input` churn while dragging. (Issue #14)
modifyGrid.addEventListener("change", function () {
    const { ok, size, message } = resolveGridSize(modifyGrid.value);
    if (ok) {
        if (size === grid.size) return;
        commitGrid(resizeGrid(grid, size)); // keeps the drawing + one undo level
    } else {
        alert(message);
    }
});

// --- brush size (issue #22) ---

const brushSizeInput = document.getElementById("brush-size");
const brushSizeText = document.getElementById("brush-size-text");

function updateBrushSize() {
    brushSize = resolveBrushSize(brushSizeInput.value);
    brushSizeInput.value = String(brushSize);
    brushSizeText.textContent = `Brush: ${brushSize}x${brushSize}`;
    if (hoverIndex !== null) render();
}

updateBrushSize();
brushSizeInput.addEventListener("input", updateBrushSize);
brushSizeInput.addEventListener("change", updateBrushSize);

// --- export scale (issue #29) ---

const exportScaleInput = document.getElementById("export-scale");
const exportScaleText = document.getElementById("export-scale-text");

function updateExportScale() {
    exportScale = resolveExportScale(exportScaleInput.value);
    exportScaleInput.value = String(exportScale);
    exportScaleText.textContent = `Export scale: ${exportScale}px/cell`;
}

updateExportScale();
exportScaleInput.addEventListener("input", updateExportScale);
exportScaleInput.addEventListener("change", updateExportScale);

// --- start ---

setupCanvas();
render();
undoButton.disabled = !canUndo(grid);
redoButton.disabled = !canRedo(grid);
