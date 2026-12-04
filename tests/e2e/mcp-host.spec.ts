import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

// Simulated MCP Apps host: the real AppBridge of @modelcontextprotocol/ext-apps in Chrome, the view HTML from the real
// server's resources/read in a sandboxed iframe, and the view's tool calls forwarded to the real stdio server.
// Host behaviours modelled (not a proof of any named client):
//  full          the spec path: tool result with content, structuredContent and _meta
//  no-meta       result without _meta (claude.ai-style per anthropics/claude-code#103809: content, isError, structuredContent)
//  json-text     only content = JSON.stringify(structuredContent), no tool input (Code-tab style per #103809)
//  call-blocked  no _meta and the host rejects the view's tool call (error text as in anthropics/claude-code#106708)
//  no-ref        a result that names no board at all, no tool input
// CODE_LENS_MCP_SERVER lets scripts/smoke-packages.mjs run the same host models against an unpacked package.
const SERVER = resolve(process.env.CODE_LENS_MCP_SERVER ?? 'apps/mcp/dist/index.js');
const UI_URI = 'ui://code-lens/board.html';
const AFTER = 'CODELENS_CANARY_AFTER_M7Q2X';
type Mode = 'full' | 'no-meta' | 'json-text' | 'call-blocked' | 'no-ref';

let client: Client;
let hostScript: string;
test.beforeAll(async () => {
  client = new Client({ name: 'code-lens-sim-host', version: '0.0.0' }, { capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } } as never });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER], stderr: 'pipe' }));
  const bundle = await build({
    stdin: { contents: "import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge'; window.__codeLensHost = { AppBridge, PostMessageTransport };", resolveDir: resolve('.'), loader: 'ts' },
    bundle: true, platform: 'browser', format: 'iife', write: false, logLevel: 'error',
  });
  hostScript = bundle.outputFiles[0].text;
});
test.afterAll(async () => { await client?.close(); });

const calls: string[] = [];
async function mountHost(page: Page, mode: Mode, args: Record<string, unknown> = { board: 'demo' }) {
  calls.length = 0;
  const html = ((await client.readResource({ uri: UI_URI })).contents[0] as { text: string }).text;
  const real = await client.callTool({ name: 'show_code_map', arguments: args });
  const result = mode === 'full' ? real
    : mode === 'json-text' ? { content: [{ type: 'text', text: JSON.stringify(real.structuredContent) }] }
    : mode === 'no-ref' ? { content: [{ type: 'text', text: 'done' }] }
    : { content: real.content, structuredContent: real.structuredContent, isError: false };
  const input = mode === 'full' || mode === 'no-meta' || mode === 'call-blocked' ? { arguments: args } : null;
  await page.exposeFunction('__hostCallTool', async (params: { name: string; arguments?: Record<string, unknown> }) => {
    calls.push(params.name);
    if (mode === 'call-blocked') throw new Error('MCP error -32603: IPC not available for MCP tool call');
    return client.callTool(params);
  });
  // A real, secure (https, fulfilled locally, never on the network) origin: Chrome refuses sandboxed srcdoc frames under
  // about:blank, and board validation needs crypto.subtle, which exists only in secure contexts (as in real hosts).
  const origin = 'https://code-lens-sim-host.test/';
  await page.route(`${origin}**`, route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><body style="margin:0"><iframe id="view" sandbox="allow-scripts" style="width:1400px;height:860px;border:0"></iframe><script>${hostScript.replaceAll('</script', '<\\/script')}</script></body></html>` }));
  await page.goto(origin);
  await page.evaluate(async ({ html, result, input }) => {
    const { AppBridge, PostMessageTransport } = (window as any).__codeLensHost;
    const iframe = document.getElementById('view') as HTMLIFrameElement;
    const bridge = new AppBridge(null, { name: 'sim-host', version: '0.0.0' }, { serverTools: {}, openLinks: {} });
    bridge.oncalltool = async (params: unknown) => (window as any).__hostCallTool(params);
    bridge.oninitialized = async () => { if (input) await bridge.sendToolInput(input); await bridge.sendToolResult(result); };
    await bridge.connect(new PostMessageTransport(iframe.contentWindow!, iframe.contentWindow!));
    iframe.srcdoc = html;
  }, { html, result, input });
  return page.frameLocator('#view');
}

for (const mode of ['full', 'no-meta', 'json-text'] as const) {
  test(`simulated host "${mode}": the view shows the synthetic board`, async ({ page }) => {
    const view = await mountHost(page, mode);
    await expect(view.locator('.mcp-header')).toContainText('Code Lens MCP demo (synthetic)', { timeout: 15_000 });
    await expect(view.locator('.cm-line', { hasText: AFTER })).toHaveCount(1);
  });
}

test('simulated host "call-blocked": the view names the failing step and the host error', async ({ page }) => {
  const view = await mountHost(page, 'call-blocked');
  const status = view.getByRole('status');
  await expect(status).toContainText('CL-4', { timeout: 15_000 });
  await expect(status).toContainText('IPC not available');
});

for (const mode of ['full', 'json-text'] as const) {
  test(`simulated host "${mode}": focus and Before requests from show_code_map reach the view`, async ({ page }) => {
    const view = await mountHost(page, mode, { board: 'demo', focus: 'UpdateButtonState', changes: 'before' });
    await expect(view.locator('.mcp-header')).toContainText('Code Lens MCP demo (synthetic)', { timeout: 15_000 });
    await expect(view.getByRole('button', { name: 'Show changes' })).toHaveAttribute('aria-pressed', 'false');
    await expect(view.locator('.cm-card.selected')).toContainText('UpdateButtonState');
    await expect(view.locator('.mcp-find-result')).toContainText('1/1');
    await expect(view.getByRole('searchbox', { name: 'Find a method or frame' })).toHaveValue('UpdateButtonState');
  });
}

test('simulated host: find a method or frame on demand; edits show a "not saved" chip only after the first edit', async ({ page }) => {
  const view = await mountHost(page, 'full');
  await expect(view.locator('.mcp-header')).toContainText('Code Lens MCP demo (synthetic)', { timeout: 15_000 });
  await expect(view.locator('.mcp-dirty')).toHaveCount(0);
  await view.getByRole('button', { name: 'Find method (Ctrl+F)' }).click();
  const find = view.getByRole('searchbox', { name: 'Find a method or frame' });
  await find.fill('IsMarketOpen');
  await find.press('Enter');
  await expect(view.locator('.cm-card.selected')).toContainText('IsMarketOpen');
  await expect(view.locator('.mcp-find-result')).toContainText('1/1');
  await find.fill('no-such-method-xyz');
  await find.press('Enter');
  await expect(view.locator('.mcp-find-result')).toContainText('Not found');
  await find.fill('Shop availability');
  await find.press('Enter');
  await expect(view.locator('.mcp-find-result')).toContainText('1/');
  await find.press('Escape');
  // An edit (a new note by double click on empty board) makes the chip appear; its hint says edits are not kept.
  await view.locator('.cm-canvas').dblclick({ position: { x: 30, y: 700 } });
  await expect(view.locator('.mcp-dirty')).toBeVisible();
  await expect(view.locator('.mcp-dirty')).toHaveAttribute('title', /not saved/);
  for (const gone of ['Refresh', 'Own board (local)', 'Open in browser', 'Обновить', 'Своя доска (локально)', 'Открыть в браузере']) await expect(view.getByRole('button', { name: gone, exact: true })).toHaveCount(0);
  await expect(view.getByRole('button', { name: /Save a copy/ })).toHaveCount(0);
});

test('simulated host "no-ref": the view reports a result without a board reference and its field names only', async ({ page }) => {
  const view = await mountHost(page, 'no-ref');
  const status = view.getByRole('status');
  await expect(status).toContainText('CL-3', { timeout: 15_000 });
  await expect(status).toContainText('content');
  await expect(status).not.toContainText('done');
});
