// Browser smoke tests for SVG export (issue #32).
// A minimal static server is started in-memory so ES modules work
// (file:// would block them).
import { test, expect } from '@playwright/test';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportSvg, DEFAULT_EXPORT_SCALE, STORAGE_KEY } from '../lib.js';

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

test.beforeEach(async ({ page }) => {
  await page.goto(base);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});

test('Save SVG button exists, is visible, enabled, and reachable', async ({ page }) => {
  const button = page.locator('#export-svg');
  await expect(button).toBeVisible();
  await expect(button).toBeEnabled();
  await expect(button).toHaveText('Save SVG');
  await expect(button).toHaveAttribute('aria-label', 'Save the drawing as an SVG image');
  await button.focus();
  await expect(button).toBeFocused();
});

test('exports a painted 16x16 stroke as deterministic SVG matching exportSvg()', async ({ page }) => {
  const board = page.locator('#board');
  const box = await board.boundingBox();
  const cy = box.y + box.height / 2;

  // Paint a known horizontal black stroke across the default 16x16 grid.
  await page.mouse.move(box.x + box.width * 0.25, cy);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.65, cy, { steps: 6 });
  await page.mouse.up();

  // Trigger the Save SVG download via the real button.
  const exportButton = page.locator('#export-svg');
  await expect(exportButton).toBeVisible();
  await expect(exportButton).toBeEnabled();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    exportButton.click(),
  ]);

  // 1. Filename matches etch-a-sketch-<size>x<size>.svg.
  expect(download.suggestedFilename()).toMatch(/^etch-a-sketch-\d+x\d+\.svg$/);

  const file = await download.path();
  const buf = await readFile(file);
  const svg = buf.toString('utf8');

  // 2. Starts with <svg.
  expect(svg.startsWith('<svg')).toBe(true);

  // 3. Contains the 16x16 viewBox and white background rect.
  expect(svg).toContain('viewBox="0 0 16 16"');
  expect(svg).toContain('<rect width="16" height="16" fill="white"/>');

  // 4. Contains at least one painted black cell rect.
  expect(svg).toMatch(/<rect x="\d+" y="\d+" width="1" height="1" fill="black"\/>/);

  // 5. Matches exportSvg() from lib.js byte-for-byte against persisted localStorage grid.
  const raw = await page.evaluate((key) => window.localStorage.getItem(key), STORAGE_KEY);
  expect(raw).not.toBeNull();
  const { size, cells } = JSON.parse(raw);
  expect(size).toBe(16);
  expect(cells.some((c) => c === 'black')).toBe(true);

  const expected = exportSvg(size, cells, DEFAULT_EXPORT_SCALE);
  expect(svg).toBe(expected);
  expect(buf.equals(Buffer.from(expected, 'utf8'))).toBe(true);
});

test('SVG export reflects custom colour and export-scale slider', async ({ page }) => {
  // Select the Colour tool and pick a custom colour.
  await page.click('.tool-button.custom');
  await page.locator('#custom-color').evaluate((el) => {
    el.value = '#ff0000';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });

  // Paint a single cell at the centre of the 16x16 board.
  const box = await page.locator('#board').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.up();

  // Change export scale from default 12px/cell to 20px/cell.
  const customScale = 20;
  await page.locator('#export-scale').evaluate((el, scale) => {
    el.value = String(scale);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, customScale);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#export-svg'),
  ]);

  expect(download.suggestedFilename()).toBe('etch-a-sketch-16x16.svg');
  const buf = await readFile(await download.path());
  const svg = buf.toString('utf8');

  expect(svg).toContain(`width="${16 * customScale}" height="${16 * customScale}"`);
  expect(svg).toContain('fill="#ff0000"');

  const raw = await page.evaluate((key) => window.localStorage.getItem(key), STORAGE_KEY);
  const { size, cells } = JSON.parse(raw);
  const expected = exportSvg(size, cells, customScale);
  expect(svg).toBe(expected);
  expect(buf.equals(Buffer.from(expected, 'utf8'))).toBe(true);
});
