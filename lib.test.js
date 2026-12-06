// Unit tests for the pure grid/colour logic in lib.js.
// Run with: node --test lib.test.js  (no dependencies, stdlib only)
import test from "node:test";
import assert from "node:assert/strict";

import {
    MIN_GRID_SIZE,
    MAX_GRID_SIZE,
    MIN_EXPORT_SCALE,
    MAX_EXPORT_SCALE,
    DEFAULT_EXPORT_SCALE,
    resolveExportScale,
    exportPngFilename,
    resolveGridSize,
    cellCount,
    randomColorFor,
    pickRandomColor,
    TOOLS,
    isToolId,
    toolColor,
    exportSvg,
} from "./lib.js";

test("MIN/MAX grid size bounds", () => {
    assert.equal(MIN_GRID_SIZE, 1);
    assert.equal(MAX_GRID_SIZE, 150);
});

test("resolveGridSize accepts valid slider values as strings", () => {
    assert.deepEqual(resolveGridSize("16"), { ok: true, size: 16, message: "" });
    assert.equal(resolveGridSize("2").size, 2);
    assert.equal(resolveGridSize("150").size, 150);
    assert.equal(resolveGridSize(16).size, 16); // numbers pass through
});

test("resolveGridSize rejects out-of-range values", () => {
    for (const bad of ["0", "151", "999", "-1"]) {
        const r = resolveGridSize(bad);
        assert.equal(r.ok, false, `expected ${bad} to be rejected`);
        assert.equal(r.size, null);
        assert.match(r.message, /integer between 1-150/);
    }
});

test("resolveGridSize rejects non-numeric values", () => {
    for (const bad of ["", "abc", "3.7", null, undefined, NaN]) {
        const r = resolveGridSize(bad);
        assert.equal(r.ok, false, `expected ${String(bad)} to be rejected`);
        assert.equal(r.size, null);
    }
});

test("cellCount is the square of the size", () => {
    assert.equal(cellCount(1), 1);
    assert.equal(cellCount(16), 256);
    assert.equal(cellCount(150), 22500);
});

test("randomColorFor formats a full-saturation HSL colour for a given hue", () => {
    assert.equal(randomColorFor(0), "hsl(0, 100%, 50%)");
    assert.equal(randomColorFor(123), "hsl(123, 100%, 50%)");
    assert.equal(randomColorFor(359), "hsl(359, 100%, 50%)");
    // boundary: 360 is out of range (hues wrap, the tool clamps to 0-359)
    assert.throws(() => randomColorFor(360), RangeError);
    assert.throws(() => randomColorFor(-1), RangeError);
    assert.throws(() => randomColorFor(1.5), RangeError);
    assert.throws(() => randomColorFor("12"), RangeError);
});

test("pickRandomColor returns a full-saturation HSL colour", () => {
    for (let i = 0; i < 200; i++) {
        const c = pickRandomColor();
        const m = c.match(/^hsl\((\d{1,3}), 100%, 50%\)$/);
        assert.ok(m, `unexpected colour format: ${c}`);
        const hue = Number.parseInt(m[1], 10);
        assert.ok(hue >= 0 && hue < 360);
    }
});

test("pickRandomColor varies between calls", () => {
    const colours = new Set(Array.from({ length: 50 }, () => pickRandomColor()));
    assert.ok(colours.size > 1, "expected at least two distinct colours in 50 draws");
});

test("TOOLS exposes the four toolbar tools with stable ids", () => {
    assert.deepEqual(Object.keys(TOOLS).sort(), ["black", "custom", "random", "white"]);
    assert.equal(TOOLS.black.label, "Black");
    assert.equal(TOOLS.white.label, "Eraser");
    assert.equal(TOOLS.random.label, "Random Colour");
    assert.equal(TOOLS.custom.label, "Colour");
});

test("isToolId only accepts known tool ids", () => {
    assert.ok(isToolId("black"));
    assert.ok(isToolId("white"));
    assert.ok(isToolId("random"));
    assert.ok(isToolId("custom"));
    assert.ok(!isToolId("blue"));
    assert.ok(!isToolId("__proto__"));
});

test("toolColor resolves the colour each tool paints with", () => {
    assert.equal(toolColor("black", "#000000"), "black");
    assert.equal(toolColor("white", "#000000"), "white");
    // random: an hsl(...) string, format-checked (the exact hue varies)
    assert.match(toolColor("random", "#000000"), /^hsl\(\d{1,3}, 100%, 50%\)$/);
    // custom: the picker's value, normalised to lowercase
    assert.equal(toolColor("custom", "#35618F"), "#35618f");
    assert.equal(toolColor("custom", "#FF0000"), "#ff0000");
});

test("toolColor rejects malformed custom colours and unknown tools", () => {
    for (const bad of ["", "#12345", "#1234567", "red", "123456", "#GGGGGG", null, 42]) {
        assert.throws(() => toolColor("custom", bad), /Invalid custom colour/);
    }
    assert.throws(() => toolColor("blue", "#000000"), /Unknown tool/);
});

// --- exportSvg (issue #27) ------------------------------------------------

test("exportSvg emits a white background plus one rect per painted cell", () => {
    // 3x3 grid with 2 painted cells: (1, 0) -> index 1 and (2, 2) -> index 8.
    const cells = [
        null, "black", null,
        null, null, null,
        null, null, "#35618f",
    ];
    const svg = exportSvg(3, cells);
    assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3 3">'));
    assert.ok(svg.endsWith("</svg>"));
    const rects = svg.match(/<rect\b[^>]*\/>/g) || [];
    assert.equal(rects.length, 3, "1 background rect + 2 painted cell rects");
    assert.equal(rects[0], '<rect width="3" height="3" fill="white"/>');
    assert.equal(rects[1], '<rect x="1" y="0" width="1" height="1" fill="black"/>');
    assert.equal(rects[2], '<rect x="2" y="2" width="1" height="1" fill="#35618f"/>');
});

test("exportSvg skips null cells (blank grid has only the white background)", () => {
    const svg = exportSvg(2, [null, null, null, null]);
    const rects = svg.match(/<rect\b[^>]*\/>/g) || [];
    assert.equal(rects.length, 1);
    assert.equal(rects[0], '<rect width="2" height="2" fill="white"/>');
});

test("exportSvg XML-escapes special characters in cell colour strings", () => {
    const svg = exportSvg(1, ['evil&<"&>']);
    assert.ok(
        svg.includes('fill="evil&amp;&lt;&quot;&amp;&gt;"'),
        `expected escaped fill attribute, got:\n${svg}`
    );
    assert.ok(!svg.includes('evil&<"&>'));
});

test("exportSvg is deterministic for identical inputs", () => {
    const cells = ["hsl(120, 100%, 50%)", null, "white", "#ff0000"];
    assert.equal(exportSvg(2, cells), exportSvg(2, cells));
});

test("exportSvg throws on size/cells mismatch or invalid size", () => {
    assert.throws(() => exportSvg(3, [null, null]), RangeError);
    assert.throws(() => exportSvg(2, new Array(5).fill(null)), RangeError);
    assert.throws(() => exportSvg(2, null), RangeError);
    assert.throws(() => exportSvg(0, []), RangeError);
    assert.throws(() => exportSvg(-1, []), RangeError);
    assert.throws(() => exportSvg(151, new Array(151 * 151).fill(null)), RangeError);
});

test("exportSvg emits scaled width/height when scale is supplied and rejects bad scale", () => {
    const svg = exportSvg(3, new Array(9).fill(null), 12);
    assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 3 3">'));
    const svg24 = exportSvg(4, new Array(16).fill(null), 24);
    assert.ok(svg24.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 4 4">'));
    assert.throws(() => exportSvg(2, new Array(4).fill(null), 0), RangeError);
    assert.throws(() => exportSvg(2, new Array(4).fill(null), -4), RangeError);
    assert.throws(() => exportSvg(2, new Array(4).fill(null), 1.5), RangeError);
});

// --- export scale (issue #29) ---------------------------------------------

test("export scale bounds and resolveExportScale", () => {
    assert.equal(MIN_EXPORT_SCALE, 4);
    assert.equal(MAX_EXPORT_SCALE, 24);
    assert.equal(DEFAULT_EXPORT_SCALE, 12);
    assert.equal(resolveExportScale(12), 12);
    assert.equal(resolveExportScale("20"), 20);
    assert.equal(resolveExportScale(1), 4);
    assert.equal(resolveExportScale(100), 24);
    assert.equal(resolveExportScale(7.6), 8);
    for (const bad of ["", "abc", null, undefined, NaN, Infinity, {}, Symbol("x")]) {
        assert.equal(resolveExportScale(bad), 12, `expected ${String(bad)} to fall back to 12`);
    }
});

test("exportPngFilename preserves default name at 12px and includes scale otherwise", () => {
    assert.equal(exportPngFilename(16), "etch-a-sketch-16x16.png");
    assert.equal(exportPngFilename(16, 12), "etch-a-sketch-16x16.png");
    assert.equal(exportPngFilename(16, "12"), "etch-a-sketch-16x16.png");
    assert.equal(exportPngFilename(16, 4), "etch-a-sketch-16x16@4px.png");
    assert.equal(exportPngFilename(32, 24), "etch-a-sketch-32x32@24px.png");
});
