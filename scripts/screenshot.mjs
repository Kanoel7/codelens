#!/usr/bin/env node
// Makes the README screenshot from the CURRENT build: the offline viewer (apps/mcp/dist/ui/viewer.html) with the
// synthetic shop fixture (fixtures/boards/shop-availability.fixture.codelens.json). No user data, no network.
// Usage: npm run build && node scripts/screenshot.mjs   ->  docs/images/code-map.png
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const viewer = join(repo, 'apps/mcp/dist/ui/viewer.html');
const board = join(repo, 'fixtures/boards/shop-availability.fixture.codelens.json');
const out = join(repo, 'docs/images/code-map.png');

const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch());
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, locale: 'en-US', deviceScaleFactor: 1 });
  const external = [];
  page.on('request', request => { if (!/^(file|data|blob):/.test(request.url())) external.push(request.url()); });
  await page.goto(pathToFileURL(viewer).href);
  await page.locator('input[type=file]').setInputFiles(board);
  await page.locator('.cm-card').first().waitFor({ timeout: 15_000 });
  await page.waitForTimeout(500);
  mkdirSync(dirname(out), { recursive: true });
  await page.screenshot({ path: out });
  if (external.length) throw new Error(`the viewer made network requests: ${external.length}`);
  console.log(`Wrote ${out}`);
} finally { await browser.close(); }
