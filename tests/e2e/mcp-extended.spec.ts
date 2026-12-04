import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { tempBase } from '../support/gitFixture';
import { pricingAnalysis, pricingRepo, writeDraft } from '../support/extendedFixture';

// The extended board in the one Code Map view (offline viewer, same CodeMapView as the panel): the side frame with
// class relations sits left of the flow, relations are labelled apart from calls, limitations show what was left out,
// Before/After still works. Simulated: a board built by the real stdio server from a synthetic repository.
const SERVER = resolve(process.env.CODE_LENS_MCP_SERVER ?? 'apps/mcp/dist/index.js');
const VIEWER = resolve(process.env.CODE_LENS_VIEWER ?? 'apps/mcp/dist/ui/viewer.html');
const SHOT = process.env.CODE_LENS_SHOT ?? '.tmp/screenshots';

test('extended board: side frame of class relations left of the flow, limitations, Before/After', async ({ page }) => {
  const client = new Client({ name: 'code-lens-extended-e2e', version: '0.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER], cwd: tempBase('neutral'), stderr: 'pipe', env: { ...process.env, CODE_LENS_NO_LAUNCH: '1', CODE_LENS_DATA_DIR: tempBase('ext e2e data') } as Record<string, string> }));
  try {
    const drafts = /Drafts folder: (.+)/.exec(((await client.callTool({ name: 'get_board_recipe', arguments: {} })).content as Array<{ text: string }>)[0].text)![1].trim();
    writeDraft(drafts, 'extended.json', pricingAnalysis(pricingRepo('ext e2e'), true));
    const shown = await client.callTool({ name: 'show_board', arguments: { file: 'extended.json' } });
    expect(shown.isError).toBeFalsy();
    const viewId = (shown._meta?.['code-lens/view'] as { viewId: string }).viewId;
    const board = ((await client.callTool({ name: 'code_lens_board_view', arguments: { viewId } })).structuredContent as { board: unknown }).board;

    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto(pathToFileURL(VIEWER).href);
    await page.locator('input[type=file]').setInputFiles({ name: 'extended.codelens.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(board)) });
    await expect(page.locator('.cm-card').first()).toBeVisible({ timeout: 15_000 });
    const side = page.locator('.cm-frame[data-frame-id="f-classes"]'), flow = page.locator('.cm-frame[data-frame-id="f-price"]');
    await expect(side.locator('.cm-frame-title')).toHaveText('Who owns the pricing logic');
    const sideBox = (await side.boundingBox())!, flowBox = (await flow.boundingBox())!;
    expect(sideBox.x + sideBox.width).toBeLessThanOrEqual(flowBox.x + 1); // left of the main flow
    await expect(page.locator('.cm-edge[data-kind="inherits"]')).toHaveCount(1);
    await expect(page.locator('.cm-edge[data-kind="owns"]')).toHaveCount(1);
    await expect(page.locator('.cm-edge[data-kind="inherits"] text')).toHaveText('inherits');
    await expect(page.locator('.cm-edge[data-kind="owns"] text')).toHaveText('owns');
    await expect(page.locator('.cm-edge[data-kind="call"]').first()).toBeVisible();
    await expect(flow.locator('.cm-frame-limits')).toContainText('Not shown:');
    await expect(page.locator('section[data-card-id="c-total"]')).toBeVisible();
    await mkdir(SHOT, { recursive: true });
    await page.getByRole('button', { name: 'Fit diagram' }).click();
    await page.screenshot({ path: join(SHOT, 'extended-board.png') });
    // Before/After: the side frame and its relations exist on both sides.
    await page.getByRole('button', { name: 'Show changes', exact: true }).click();
    await expect(page.locator('.cm-edge[data-kind="inherits"]')).toHaveCount(1);
    await expect(page.locator('section[data-card-id="c-apply"]')).not.toContainText('Math.min');
  } finally { await client.close(); }
});
