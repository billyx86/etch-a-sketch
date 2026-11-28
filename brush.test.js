// Unit tests for brush size helpers and brush undo/redo semantics (issue #22).
// Run with: node --test brush.test.js  (no dependencies, stdlib only)
import test from "node:test";
import assert from "node:assert/strict";

import {
    MIN_BRUSH,
    MAX_BRUSH,
    resolveBrushSize,
    brushCells,
    brushStrokeCells,
    paintBrushCell,
    lineCells,
    createGrid,
    paintCell,
    applyPaint,
    commitStroke,
    undo,
    redo,
} from "./lib.js";

test("MIN/MAX brush size bounds", () => {
    assert.equal(MIN_BRUSH, 1);
    assert.equal(MAX_BRUSH, 5);
});

test("resolveBrushSize accepts valid integers and numeric strings", () => {
    for (let n = 1; n <= 5; n++) {
        assert.equal(resolveBrushSize(n), n);
        assert.equal(resolveBrushSize(String(n)), n);
    }
});

test("resolveBrushSize clamps out-of-range values into [1, 5]", () => {
    assert.equal(resolveBrushSize(0), 1);
    assert.equal(resolveBrushSize(-10), 1);
    assert.equal(resolveBrushSize("-3"), 1);
    assert.equal(resolveBrushSize(6), 5);
    assert.equal(resolveBrushSize(99), 5);
    assert.equal(resolveBrushSize("500"), 5);
});

test("resolveBrushSize rounds fractional values before clamping", () => {
    assert.equal(resolveBrushSize(1.4), 1);
    assert.equal(resolveBrushSize(1.5), 2);
    assert.equal(resolveBrushSize(2.6), 3);
    assert.equal(resolveBrushSize("3.4"), 3);
    assert.equal(resolveBrushSize("4.6"), 5);
    assert.equal(resolveBrushSize(0.4), 1);
    assert.equal(resolveBrushSize(5.4), 5);
});

test("resolveBrushSize falls back to 1 on non-numeric inputs and never throws", () => {
    for (const bad of ["", "abc", null, undefined, NaN, Infinity, -Infinity, {}, Symbol("x")]) {
        assert.equal(resolveBrushSize(bad), 1, `expected ${String(bad)} to fall back to 1`);
    }
});

test("brushCells with size 1 is the identity on any grid cell", () => {
    assert.deepEqual(brushCells(8, 0, 1), [0]);
    assert.deepEqual(brushCells(8, 27, 1), [27]);
    assert.deepEqual(brushCells(8, 63, 1), [63]);
    assert.deepEqual(brushCells(1, 0, 1), [0]);
});

test("brushCells produces a symmetric n×n square for odd sizes in the interior", () => {
    // 8x8 grid, centre at (3, 3) -> index 27.
    const sq3 = brushCells(8, 3 * 8 + 3, 3);
    assert.equal(sq3.length, 9);
    assert.deepEqual(sq3, [
        2 * 8 + 2, 2 * 8 + 3, 2 * 8 + 4,
        3 * 8 + 2, 3 * 8 + 3, 3 * 8 + 4,
        4 * 8 + 2, 4 * 8 + 3, 4 * 8 + 4,
    ]);

    // 5x5 square centred at (3, 3) on an 8x8 grid: rows 1..5, cols 1..5 -> 25 cells.
    const sq5 = brushCells(8, 3 * 8 + 3, 5);
    assert.equal(sq5.length, 25);
    assert.equal(sq5[0], 1 * 8 + 1);
    assert.equal(sq5[sq5.length - 1], 5 * 8 + 5);
    assert.ok(sq5.includes(3 * 8 + 3), "includes the centre cell");
});

test("brushCells covers n×n cells for even sizes in the interior", () => {
    assert.equal(brushCells(8, 3 * 8 + 3, 2).length, 4);
    assert.equal(brushCells(8, 3 * 8 + 3, 4).length, 16);
    assert.ok(brushCells(8, 3 * 8 + 3, 2).includes(3 * 8 + 3));
    assert.ok(brushCells(8, 3 * 8 + 3, 4).includes(3 * 8 + 3));
});

test("brushCells clamps at grid borders and corners without wrapping rows", () => {
    // Top-left corner (0, 0) on a 6x6 grid with 3x3 brush: only (0,0),(0,1),(1,0),(1,1).
    assert.deepEqual(brushCells(6, 0, 3), [0, 1, 6, 7]);
    // Bottom-right corner (5, 5) on a 6x6 grid with 3x3 brush: (4,4),(4,5),(5,4),(5,5).
    assert.deepEqual(brushCells(6, 35, 3), [28, 29, 34, 35]);
    // Right edge (5, 2) on a 6x6 grid with 3x3 brush: cols 4..5, rows 1..3 (never wraps to col 0).
    const rightEdge = brushCells(6, 2 * 6 + 5, 3);
    assert.deepEqual(rightEdge, [10, 11, 16, 17, 22, 23]);
    assert.ok(rightEdge.every((i) => i % 6 >= 4), "no cells wrapped to the left edge");
    // 1x1 grid with max brush still returns only [0].
    assert.deepEqual(brushCells(1, 0, 5), [0]);
});

test("brushStrokeCells deduplicates cells and includes both endpoints", () => {
    // Size 1 matches lineCells identically.
    assert.deepEqual(brushStrokeCells(8, 0, 3 * 8 + 5, 1), lineCells(8, 0, 3 * 8 + 5));

    // Horizontal stroke at row 3 from col 1 to col 5 on 8x8 with brush 3:
    // covers rows 2..4, cols 0..6 = 3 * 7 = 21 unique cells.
    const from = 3 * 8 + 1;
    const to = 3 * 8 + 5;
    const stroke = brushStrokeCells(8, from, to, 3);
    assert.equal(stroke.length, 21);
    assert.equal(new Set(stroke).size, stroke.length, "all indices are unique");
    assert.ok(stroke.includes(from), "includes start endpoint");
    assert.ok(stroke.includes(to), "includes end endpoint");
    // Endpoints' outer brush corners are included too.
    assert.ok(stroke.includes(2 * 8 + 0), "start brush top-left corner");
    assert.ok(stroke.includes(4 * 8 + 6), "end brush bottom-right corner");
});

test("brushStrokeCells for a zero-length stroke matches brushCells", () => {
    assert.deepEqual(brushStrokeCells(8, 27, 27, 3), brushCells(8, 27, 3));
});

test("paintBrushCell paints a brush square as ONE undo/redo level (keyboard click contract)", () => {
    const g = createGrid(8);
    // Pre-paint one cell inside the 3x3 footprint to verify exact pre-state restoration.
    paintCell(g, 3 * 8 + 3, "red");
    assert.equal(g.history.length, 1);

    const changed = paintBrushCell(g, 3 * 8 + 3, 3, "black");
    assert.equal(changed, 9, "all 9 cells in the 3x3 square changed to black");
    assert.equal(g.history.length, 2, "whole brush click is ONE undo level");

    // Clicking the same spot with the same colour again is a no-op.
    assert.equal(paintBrushCell(g, 3 * 8 + 3, 3, "black"), 0);
    assert.equal(g.history.length, 2);

    // One undo reverts the entire 3x3 square back to pre-click state (centre is red again).
    assert.equal(undo(g), true);
    assert.equal(g.cells[3 * 8 + 3], "red");
    for (const idx of brushCells(8, 3 * 8 + 3, 3)) {
        if (idx !== 3 * 8 + 3) assert.equal(g.cells[idx], null);
    }

    // One redo reapplies the entire 3x3 square.
    assert.equal(redo(g), true);
    for (const idx of brushCells(8, 3 * 8 + 3, 3)) {
        assert.equal(g.cells[idx], "black");
    }
});

test("a brushed drag stroke commits as ONE undo/redo level and reverts cleanly", () => {
    const g = createGrid(8);
    const changes = applyPaint(g, brushStrokeCells(8, 3 * 8 + 1, 3 * 8 + 5, 3), "black");
    assert.equal(commitStroke(g, changes), 21);
    assert.equal(g.history.length, 1);
    assert.equal(g.cells.filter((c) => c === "black").length, 21);

    assert.equal(undo(g), true);
    assert.ok(g.cells.every((c) => c === null), "undo reverts the entire brushed stroke");

    assert.equal(redo(g), true);
    assert.equal(g.cells.filter((c) => c === "black").length, 21, "redo restores the entire brushed stroke");
});
