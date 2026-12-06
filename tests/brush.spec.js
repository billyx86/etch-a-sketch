// Browser E2E tests for brush size control (issue #22).
// A minimal static server is started in-memory so ES modules work
// (file:// would block them).
import { test, expect } from '@playwright/test';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
};

let server;
let base;

test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, base).pathname);
    if (p === '/') p = '/index.html';
    const file = path.join(ROOT, p);
    readFile(file)
      .then((buf) => {
        res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
        res.end(buf);
      })
      .catch(() => res.writeHead(404).end('not found'));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
});

test.afterAll(async () => {
  await new Promise((r) => server.close(r));
});

// Count non-white pixels on the drawing canvas.
async function paintedPixels(page) {
  return page.evaluate(() => {
    const c = document.getElementById('board');
    const ctx = c.getContext('2d');
    const { width, height } = c;
    const d = ctx.getImageData(0, 0, width, height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] < 250 || d[i + 1] < 250 || d[i + 2] < 250) n++;
    }
    return n;
  });
}

test.beforeEach(async ({ page }) => {
  await page.goto(base);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});

test('brush-size slider defaults to 1 and updates via keyboard', async ({ page }) => {
  const slider = page.locator('#brush-size');
  const readout = page.locator('#brush-size-text');

  await expect(slider).toHaveValue('1');
  await expect(readout).toHaveText('Brush: 1x1');

  await slider.focus();
  await slider.press('ArrowRight');
  await slider.press('ArrowRight');
  await expect(slider).toHaveValue('3');
  await expect(readout).toHaveText('Brush: 3x3');

  await slider.press('End');
  await expect(slider).toHaveValue('5');
  await expect(readout).toHaveText('Brush: 5x5');

  await slider.press('Home');
  await expect(slider).toHaveValue('1');
  await expect(readout).toHaveText('Brush: 1x1');
});

test('size-3 brush drag covers more pixels than size-1 and undoes/redoes in one step', async ({ page }) => {
  const board = page.locator('#board');
  let box = await board.boundingBox();
  let cy = box.y + box.height / 2;
  let xStart = box.x + box.width * 0.3;
  let xEnd = box.x + box.width * 0.6;

  // Baseline: drag a short stroke at default brush size 1.
  await page.mouse.move(xStart, cy);
  await page.mouse.down();
  await page.mouse.move(xEnd, cy, { steps: 6 });
  await page.mouse.up();
  const size1Pixels = await paintedPixels(page);
  expect(size1Pixels).toBeGreaterThan(500);

  // Undo back to a blank board.
  await page.click('#undo');
  expect(await paintedPixels(page)).toBe(0);

  // Switch brush size to 3 and repeat the exact same drag.
  await page.locator('#brush-size').evaluate((el) => {
    el.value = '3';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(page.locator('#brush-size-text')).toHaveText('Brush: 3x3');

  box = await board.boundingBox();
  cy = box.y + box.height / 2;
  xStart = box.x + box.width * 0.3;
  xEnd = box.x + box.width * 0.6;
  await page.mouse.move(xStart, cy);
  await page.mouse.down();
  await page.mouse.move(xEnd, cy, { steps: 6 });
  await page.mouse.up();
  const size3Pixels = await paintedPixels(page);
  expect(size3Pixels).toBeGreaterThan(size1Pixels);
  expect(size3Pixels).toBeGreaterThan(size1Pixels * 2);

  // Undo reverts the entire brushed stroke in ONE step; Redo restores it.
  await page.click('#undo');
  expect(await paintedPixels(page)).toBe(0);
  await expect(page.locator('#redo')).toBeEnabled();

  await page.click('#redo');
  expect(await paintedPixels(page)).toBe(size3Pixels);
});

test('keyboard Space click with brush size 3 paints a 3x3 square as one undo level', async ({ page }) => {
  const board = page.locator('#board');

  // Move cursor into the interior (3, 3) and paint at brush size 1.
  await board.focus();
  for (let i = 0; i < 3; i++) await board.press('ArrowRight');
  for (let i = 0; i < 3; i++) await board.press('ArrowDown');
  await board.press('Space');
  await board.evaluate((el) => el.blur());
  const singleCellPixels = await paintedPixels(page);
  expect(singleCellPixels).toBeGreaterThan(500);

  await page.click('#undo');
  expect(await paintedPixels(page)).toBe(0);

  // Switch brush size to 3 and paint at the same cursor position.
  await page.locator('#brush-size').evaluate((el) => {
    el.value = '3';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await board.focus();
  await board.press('Space');
  await board.evaluate((el) => el.blur());
  const brush3Pixels = await paintedPixels(page);
  expect(brush3Pixels).toBeGreaterThan(singleCellPixels * 5);

  // One undo reverts the whole 3x3 keyboard click.
  await page.click('#undo');
  expect(await paintedPixels(page)).toBe(0);
  await expect(page.locator('#undo')).toBeDisabled();
});
