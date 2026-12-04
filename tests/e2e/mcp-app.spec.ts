import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

// Local browser fallback of the MCP App (`npm run mcp:open`), built view + synthetic demo board.
// This is not a Claude/Codex host test: it proves the bundled view renders Before/After from board.json.
test('MCP App local fallback renders the synthetic board with Before/After', async ({ page }) => {
  const child = spawn(process.execPath, ['apps/mcp/dist/index.js', 'open', '--no-open'], { windowsHide: true });
  try {
    const url = await new Promise<string>((done, fail) => {
      let out = '';
      child.stdout.on('data', chunk => { out += chunk; const match = /http:\/\/127\.0\.0\.1:\d+\/v\/[A-Za-z0-9_-]+\//.exec(out); if (match) done(match[0]); });
      child.on('exit', () => fail(new Error(`server exited: ${out}`)));
    });
    await page.goto(url);
    await expect(page.locator('.mcp-header')).toContainText('Code Lens MCP demo (synthetic)');
    const after = page.locator('.cm-line', { hasText: 'CODELENS_CANARY_AFTER_M7Q2X' });
    const before = page.locator('.cm-line', { hasText: 'CODELENS_CANARY_BEFORE_K4P9Z' });
    const changes = page.getByRole('button', { name: 'Show changes' });
    await expect(changes).toHaveAttribute('aria-pressed', 'true');
    await expect(after).toHaveCount(1);
    await mkdir('.tmp/screenshots', { recursive: true });
    await page.screenshot({ path: '.tmp/screenshots/mcp-app-after.png' });
    await changes.click();
    await expect(changes).toHaveAttribute('aria-pressed', 'false');
    await expect(before).toHaveCount(1);
    await expect(after).toHaveCount(0);
    await page.screenshot({ path: '.tmp/screenshots/mcp-app-before.png' });
  } finally { child.kill(); }
});
