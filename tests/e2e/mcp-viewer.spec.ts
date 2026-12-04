import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

// Offline viewer for the user's own boards (CodeLens-Viewer.html / server/ui/viewer.html): opened from disk,
// the user picks a .codelens.json, everything happens in this browser window. The page's CSP forbids any network
// connection; the test also records every request the page makes. A CLI-made synthetic board stands in for a real one.
// CODE_LENS_VIEWER lets scripts/smoke-packages.mjs run the same checks against an unpacked package.
const VIEWER = resolve(process.env.CODE_LENS_VIEWER ?? 'apps/mcp/dist/ui/viewer.html');
const BOARD = resolve('fixtures/boards/shop-availability.fixture.codelens.json');

test('offline viewer: own board from a local file, no network, honest editing with a local copy', async ({ page }) => {
  const html = await readFile(VIEWER, 'utf8');
  expect(html).toMatch(/<meta http-equiv="Content-Security-Policy" content="[^"]*connect-src 'none'/);
  expect(html).not.toMatch(/<meta name="code-lens-view-key"/); // the server's view key exists only in the served host view
  const requests: string[] = [];
  page.on('request', request => requests.push(request.url()));
  await page.goto(pathToFileURL(VIEWER).href);
  await expect(page.getByText('is sent nowhere', { exact: false })).toBeVisible();
  await page.locator('input[type=file]').setInputFiles(BOARD);
  await expect(page.locator('.mcp-header')).toContainText('Shop availability', { timeout: 15_000 });
  await expect(page.locator('.cm-card').first()).toBeVisible();
  await expect(page.getByRole('searchbox')).toHaveCount(0); // search opens on demand (icon or Ctrl+F)
  await page.keyboard.press('Control+f');
  const find = page.getByRole('searchbox', { name: 'Find a method or frame' });
  await expect(find).toBeFocused();
  await find.fill('IsMarketOpen');
  await find.press('Enter');
  await expect(page.locator('.cm-card.selected')).toContainText('IsMarketOpen');
  await page.getByRole('button', { name: 'Find method (Ctrl+F)' }).click();
  await expect(page.getByRole('searchbox')).toHaveCount(0);
  // The offline viewer opens a file by hand; it has no second "open in browser" action of the panel.
  await expect(page.getByRole('button', { name: 'Open board in browser' })).toHaveCount(0);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save a copy' }).click()]);
  const saved = JSON.parse(await readFile(await download.path(), 'utf8'));
  const original = JSON.parse(await readFile(BOARD, 'utf8'));
  expect(saved.format).toBe('code-lens-board');
  expect(saved.analysis).toEqual(original.analysis); // source-backed facts are never changed by the viewer
  expect(download.suggestedFilename()).toMatch(/\.codelens\.json$/);
  const network = requests.filter(url => !/^(file|data|blob):/.test(url));
  expect(network).toEqual([]);
});

test('offline viewer: a file that is not a board is refused with a readable message', async ({ page }) => {
  await page.goto(pathToFileURL(VIEWER).href);
  await page.locator('input[type=file]').setInputFiles({ name: 'notes.codelens.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":"world"}') });
  await expect(page.getByRole('alert')).toContainText('not a Code Lens board');
});
