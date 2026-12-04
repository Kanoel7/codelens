import { join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { agentWritesAnalysis, changedRepo, MARKERS, repoFingerprint, secretsOf, tempBase } from '../support/gitFixture';

// "Make a board of my changes" in a simulated MCP Apps host (real AppBridge, view HTML from the real server, the view's
// tool calls forwarded to the real stdio server): a scripted agent analyses the working changes of a synthetic Git
// repository by the packaged recipe, calls show_board, and the panel shows the ordinary Code Map (CodeMapView) with
// full method cards, call arrows and Before/After. Host behaviours: "full" (spec path), "no-meta" (result without
// _meta), "json-text" (only content = JSON text). Simulation, not a proof of any named client.
const SERVER = resolve(process.env.CODE_LENS_MCP_SERVER ?? 'apps/mcp/dist/index.js');
const UI_URI = 'ui://code-lens/board.html';
const TITLE = 'Cart discount (synthetic working changes)';
let client: Client;
let hostScript: string;
let repo: string;
let drafts: string;
test.beforeAll(async () => {
  repo = changedRepo('panel');
  client = new Client({ name: 'code-lens-sim-host', version: '0.0.0' }, { capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } } as never });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER], cwd: tempBase('neutral'), stderr: 'pipe', env: { ...process.env, CODE_LENS_NO_LAUNCH: '1', CODE_LENS_DATA_DIR: tempBase('data') } as Record<string, string> }));
  const recipe = await client.callTool({ name: 'get_board_recipe', arguments: {} });
  drafts = /Drafts folder: (.+)/.exec((recipe.content as Array<{ text: string }>)[0].text)![1].trim();
  const bundle = await build({
    stdin: { contents: "import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge'; window.__codeLensHost = { AppBridge, PostMessageTransport };", resolveDir: resolve('.'), loader: 'ts' },
    bundle: true, platform: 'browser', format: 'iife', write: false, logLevel: 'error',
  });
  hostScript = bundle.outputFiles[0].text;
});
test.afterAll(async () => { await client?.close(); });

async function mountHost(page: Page, mode: 'full' | 'no-meta' | 'json-text', args: Record<string, unknown>) {
  const html = ((await client.readResource({ uri: UI_URI })).contents[0] as { text: string }).text;
  const real = await client.callTool({ name: 'show_board', arguments: args });
  const result = mode === 'full' ? real
    : mode === 'json-text' ? { content: [{ type: 'text', text: JSON.stringify(real.structuredContent) }] }
    : { content: real.content, structuredContent: real.structuredContent, isError: real.isError };
  await page.exposeFunction('__hostCallTool', async (params: { name: string; arguments?: Record<string, unknown> }) => client.callTool(params));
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
  }, { html, result, input: mode === 'json-text' ? null : { arguments: args } });
  return { view: page.frameLocator('#view'), modelSeen: JSON.stringify({ content: real.content, structuredContent: real.structuredContent }) };
}

for (const mode of ['full', 'no-meta', 'json-text'] as const) {
  test(`"${mode}" host: the agent's board of the real working changes opens in the ordinary Code Map`, async ({ page }) => {
    const before = repoFingerprint(repo);
    const { fileName, analysis } = agentWritesAnalysis(repo, drafts, `changes-${mode}.json`);
    const { view, modelSeen } = await mountHost(page, mode, { file: fileName });
    await expect(view.locator('.mcp-header')).toContainText(TITLE, { timeout: 15_000 });
    await expect(view.locator('.mcp-header')).not.toContainText('Code Lens MCP demo');
    // The canonical renderer: frame, full method cards, call arrows; no other view kind.
    await expect(view.locator('.cm-frame')).toHaveCount(1);
    await expect(view.locator('.cm-card')).toHaveCount(3);
    await expect(view.locator('.cm-edge')).toHaveCount(2);
    await expect(view.locator('.git-map, .git-card, .git-confirm')).toHaveCount(0);
    // After: new code with the full body (including the comment line) of the new method.
    await expect(view.locator('.cm-line', { hasText: MARKERS.body })).toHaveCount(1);
    await expect(view.locator('.cm-line', { hasText: MARKERS.comment })).toHaveCount(1);
    if (mode === 'full' && process.env.CODE_LENS_SHOT) await page.screenshot({ path: join(process.env.CODE_LENS_SHOT, 'agent-board-after.png') });
    // Before: the old body of checkout(); the new method's code is not there.
    await view.getByRole('button', { name: 'Show changes' }).click();
    await expect(view.locator('.cm-line', { hasText: MARKERS.body })).toHaveCount(0);
    await expect(view.locator('.cm-line', { hasText: "return 'paid ' + amount;" })).toHaveCount(1);
    await expect(view.locator('.cm-edge')).toHaveCount(1);
    if (mode === 'full' && process.env.CODE_LENS_SHOT) await page.screenshot({ path: join(process.env.CODE_LENS_SHOT, 'agent-board-before.png') });
    // The model saw the title and counts only; the repository did not change.
    expect(secretsOf(analysis).filter(secret => modelSeen.includes(secret))).toEqual([]);
    expect(repoFingerprint(repo)).toBe(before);
  });
}

test('the demo board still opens unchanged in the same view', async ({ page }) => {
  const html = ((await client.readResource({ uri: UI_URI })).contents[0] as { text: string }).text;
  expect(html).toContain('data-code-lens-mcp-app="map"');
  const { view } = await (async () => {
    const real = await client.callTool({ name: 'show_code_map', arguments: { board: 'demo' } });
    await page.exposeFunction('__hostCallTool', async (params: { name: string; arguments?: Record<string, unknown> }) => client.callTool(params));
    const origin = 'https://code-lens-sim-host.test/';
    await page.route(`${origin}**`, route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><body style="margin:0"><iframe id="view" sandbox="allow-scripts" style="width:1400px;height:860px;border:0"></iframe><script>${hostScript.replaceAll('</script', '<\\/script')}</script></body></html>` }));
    await page.goto(origin);
    await page.evaluate(async ({ html, result }) => {
      const { AppBridge, PostMessageTransport } = (window as any).__codeLensHost;
      const iframe = document.getElementById('view') as HTMLIFrameElement;
      const bridge = new AppBridge(null, { name: 'sim-host', version: '0.0.0' }, { serverTools: {}, openLinks: {} });
      bridge.oncalltool = async (params: unknown) => (window as any).__hostCallTool(params);
      bridge.oninitialized = async () => { await bridge.sendToolInput({ arguments: { board: 'demo' } }); await bridge.sendToolResult(result); };
      await bridge.connect(new PostMessageTransport(iframe.contentWindow!, iframe.contentWindow!));
      iframe.srcdoc = html;
    }, { html, result: real });
    return { view: page.frameLocator('#view') };
  })();
  await expect(view.locator('.mcp-header')).toContainText('Code Lens MCP demo (synthetic)', { timeout: 15_000 });
  await expect(view.locator('.cm-card')).toHaveCount(6);
});
