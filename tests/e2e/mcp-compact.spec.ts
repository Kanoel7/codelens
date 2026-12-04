import { join, resolve } from 'node:path';
import { expect, test, type FrameLocator, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { agentWritesAnalysis, changedRepo, MARKERS, tempBase } from '../support/gitFixture';

// The Code Lens view as a narrow host side panel (simulated host: real AppBridge, view HTML and tool calls from the real
// stdio server; not a live Claude/Codex test). Checks the compact chrome around the one Code Map board, the on-demand
// search, keyboard access, and "Open board in browser" for exactly the board the panel shows.
const SERVER = resolve(process.env.CODE_LENS_MCP_SERVER ?? 'apps/mcp/dist/index.js');
const UI_URI = 'ui://code-lens/board.html';
const DEMO = 'Code Lens MCP demo (synthetic)';
const GENERATED = 'Cart discount (synthetic working changes)';
const SHOT = process.env.CODE_LENS_SHOT;
const LINK = /^http:\/\/127\.0\.0\.1:\d+\/v\/[A-Za-z0-9_-]+\/$/;
type OpenLinks = 'ok' | 'refuse' | 'absent';

let client: Client;
let hostScript: string;
let generatedFile: string;
test.beforeAll(async () => {
  client = new Client({ name: 'code-lens-sim-host', version: '0.0.0' }, { capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } } as never });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER], cwd: tempBase('neutral'), stderr: 'pipe', env: { ...process.env, CODE_LENS_NO_LAUNCH: '1', CODE_LENS_DATA_DIR: tempBase('data') } as Record<string, string> }));
  const recipe = await client.callTool({ name: 'get_board_recipe', arguments: {} });
  const drafts = /Drafts folder: (.+)/.exec((recipe.content as Array<{ text: string }>)[0].text)![1].trim();
  generatedFile = agentWritesAnalysis(changedRepo('compact'), drafts, 'compact-changes.json').fileName;
  const bundle = await build({
    stdin: { contents: "import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge'; window.__codeLensHost = { AppBridge, PostMessageTransport };", resolveDir: resolve('.'), loader: 'ts' },
    bundle: true, platform: 'browser', format: 'iife', write: false, logLevel: 'error',
  });
  hostScript = bundle.outputFiles[0].text;
});
test.afterAll(async () => { await client?.close(); });

type Host = { view: FrameLocator; calls: string[]; opened: string[]; show: (tool: 'show_code_map' | 'show_board', args: Record<string, unknown>) => Promise<string> };
/** Mounts the view in a panel of the given size; `openLinks` models a host that opens links, refuses them, or lacks the capability. */
async function mountHost(page: Page, width: number, openLinks: OpenLinks = 'ok', height = 760): Promise<Host> {
  const calls: string[] = [], opened: string[] = [], seen: string[] = [];
  const html = ((await client.readResource({ uri: UI_URI })).contents[0] as { text: string }).text;
  await page.setViewportSize({ width: Math.max(width, 800), height: height + 40 });
  await page.exposeFunction('__hostCallTool', async (params: { name: string; arguments?: Record<string, unknown> }) => {
    calls.push(params.name);
    const result = await client.callTool(params);
    seen.push(JSON.stringify(result));
    return result;
  });
  await page.exposeFunction('__hostOpenLink', async (url: string) => { opened.push(url); return openLinks === 'refuse' ? { isError: true } : {}; });
  const origin = 'https://code-lens-sim-host.test/';
  await page.route(`${origin}**`, route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><body style="margin:0"><iframe id="view" sandbox="allow-scripts" style="width:${width}px;height:${height}px;border:0"></iframe><script>${hostScript}</script></body></html>` }));
  await page.goto(origin);
  await page.evaluate(async ({ html, caps }) => {
    const { AppBridge, PostMessageTransport } = (window as any).__codeLensHost;
    const iframe = document.getElementById('view') as HTMLIFrameElement;
    const bridge = new AppBridge(null, { name: 'sim-host', version: '0.0.0' }, caps);
    bridge.oncalltool = async (params: unknown) => (window as any).__hostCallTool(params);
    bridge.onopenlink = async (params: { url: string }) => (window as any).__hostOpenLink(params.url);
    (window as any).__bridge = bridge;
    await bridge.connect(new PostMessageTransport(iframe.contentWindow!, iframe.contentWindow!));
    await new Promise<void>(done => { bridge.oninitialized = () => done(); iframe.srcdoc = html; });
  }, { html, caps: openLinks === 'absent' ? { serverTools: {} } : { serverTools: {}, openLinks: {} } });
  /** The agent shows a board in this same panel (a new tool result); returns what the model received. */
  const show = async (tool: 'show_code_map' | 'show_board', args: Record<string, unknown>) => {
    const result = await client.callTool({ name: tool, arguments: args });
    await page.evaluate(async ({ result, args }) => { const bridge = (window as any).__bridge; await bridge.sendToolInput({ arguments: args }); await bridge.sendToolResult(result); }, { result, args });
    return JSON.stringify({ content: result.content, structuredContent: result.structuredContent });
  };
  return { view: page.frameLocator('#view'), calls, opened, show };
}
const boardTitleAt = async (url: string) => ((await (await fetch(`${url}board.json`)).json()) as { title: string }).title;
const boxOf = async (view: FrameLocator, selector: string) => (await view.locator(selector).first().boundingBox())!;
const resizePanel = (page: Page, width: number) => page.evaluate(w => { (document.getElementById('view') as HTMLIFrameElement).style.width = `${w}px`; }, width);

for (const width of [600, 380]) {
  test(`${width}px side panel: one slim header, the board gets the space, no persistent search or extra buttons`, async ({ page }) => {
    const { view, show } = await mountHost(page, width);
    await show('show_code_map', { board: 'demo' });
    await expect(view.locator('.mcp-header')).toContainText(DEMO, { timeout: 15_000 });
    await expect(view.locator('.cm-card').first()).toBeVisible();
    if (SHOT) await page.screenshot({ path: join(SHOT, `compact-${width}.png`), clip: { x: 0, y: 0, width, height: 760 } });
    // One row of chrome above the board, and the board's own controls in one row.
    expect((await boxOf(view, '.mcp-header')).height).toBeLessThanOrEqual(40);
    expect((await boxOf(view, '.cm-toolbar')).height).toBeLessThanOrEqual(36);
    expect((await boxOf(view, '.cm-canvas')).height).toBeGreaterThanOrEqual(760 * 0.88);
    // Nothing pushes the panel sideways.
    expect(await view.locator('body').evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    // Search is on demand; the old buttons are gone; the main actions are there with clear names.
    await expect(view.getByRole('searchbox')).toHaveCount(0);
    for (const gone of ['Refresh', 'Own board (local)', 'Open in browser', 'Обновить', 'Своя доска (локально)', 'Открыть в браузере']) await expect(view.getByRole('button', { name: gone, exact: true })).toHaveCount(0);
    for (const name of ['Find method (Ctrl+F)', 'Open board in browser', 'Expand']) await expect(view.getByRole('button', { name, exact: true })).toBeVisible();
    // Code is not shrunk for the panel: same size as in a wide panel.
    const narrowFont = await view.locator('.cm-line').first().evaluate(el => getComputedStyle(el).fontSize);
    await page.setViewportSize({ width: 1440, height: 800 });
    await resizePanel(page, 1400);
    await expect.poll(async () => (await boxOf(view, '.mcp-header')).width).toBeGreaterThan(1300);
    expect(await view.locator('.cm-line').first().evaluate(el => getComputedStyle(el).fontSize)).toBe(narrowFont);
    if (SHOT && width === 600) await page.screenshot({ path: join(SHOT, 'compact-wide-1400.png'), clip: { x: 0, y: 0, width: 1400, height: 760 } });
  });
}

test('search on demand: the icon or Ctrl+F opens it without moving the board, Enter finds, Esc closes', async ({ page }) => {
  const { view, show } = await mountHost(page, 600);
  await show('show_code_map', { board: 'demo' });
  await expect(view.locator('.mcp-header')).toContainText(DEMO, { timeout: 15_000 });
  const canvasTop = (await boxOf(view, '.cm-canvas')).y;
  await view.getByRole('button', { name: 'Find method (Ctrl+F)', exact: true }).click();
  const find = view.getByRole('searchbox', { name: 'Find a method or frame' });
  await expect(find).toBeFocused();
  expect((await boxOf(view, '.cm-canvas')).y).toBe(canvasTop);
  await find.fill('IsMarketOpen');
  await find.press('Enter');
  await expect(view.locator('.cm-card.selected')).toContainText('IsMarketOpen');
  await expect(view.locator('.mcp-find-result')).toContainText('1/1');
  if (SHOT) await page.screenshot({ path: join(SHOT, 'compact-600-search.png'), clip: { x: 0, y: 0, width: 600, height: 760 } });
  await find.press('Escape');
  await expect(view.getByRole('searchbox')).toHaveCount(0);
  await expect(view.getByRole('button', { name: 'Find method (Ctrl+F)', exact: true })).toBeFocused();
  // Ctrl+F inside the panel (when the host lets the key reach it).
  await view.locator('.cm-canvas').click({ position: { x: 40, y: 300 } });
  await page.keyboard.press('Control+f');
  await expect(view.getByRole('searchbox', { name: 'Find a method or frame' })).toBeFocused();
  await view.getByRole('button', { name: 'Close search', exact: true }).click();
  await expect(view.getByRole('searchbox')).toHaveCount(0);
});

test('keyboard only: header actions are reachable by Tab with a visible focus ring; the "not saved" chip appears only after an edit', async ({ page }) => {
  const { view, show } = await mountHost(page, 600);
  await show('show_code_map', { board: 'demo' });
  await expect(view.locator('.mcp-header')).toContainText(DEMO, { timeout: 15_000 });
  await view.getByRole('button', { name: 'Find method (Ctrl+F)', exact: true }).focus();
  const order: string[] = [];
  for (let i = 0; i < 3; i++) {
    const focused = view.locator(':focus');
    order.push((await focused.getAttribute('aria-label')) ?? '');
    expect(await focused.evaluate(el => getComputedStyle(el).outlineStyle)).not.toBe('none');
    const box = (await focused.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(28);
    await page.keyboard.press('Tab');
  }
  expect(order).toEqual(['Find method (Ctrl+F)', 'Open board in browser', 'Expand']);
  // Secondary information appears only when it matters: the "not saved" chip after the first edit, reachable by Tab.
  await expect(view.locator('.mcp-dirty')).toHaveCount(0);
  await view.locator('.cm-canvas').dblclick({ position: { x: 30, y: 640 } });
  const dirty = view.locator('.mcp-dirty');
  await expect(dirty).toBeVisible();
  expect((await boxOf(view, '.mcp-header')).height).toBeLessThanOrEqual(40);
  await view.getByRole('button', { name: 'Find method (Ctrl+F)', exact: true }).focus();
  await page.keyboard.press('Shift+Tab');
  await expect(dirty).toBeFocused();
  await expect(dirty).toHaveAccessibleName(/not saved/);
});

test('600px: Before/After, frame choice, zoom and fit still work in the compact board controls', async ({ page }) => {
  const { view, show } = await mountHost(page, 600);
  await show('show_code_map', { board: 'demo' });
  await expect(view.locator('.mcp-header')).toContainText(DEMO, { timeout: 15_000 });
  const changes = view.getByRole('button', { name: 'Show changes' });
  await expect(changes).toHaveAttribute('aria-pressed', 'true');
  await changes.click();
  await expect(changes).toHaveAttribute('aria-pressed', 'false');
  await view.locator('.cm-frame-current').click();
  await expect(view.locator('.cm-drop-menu')).toBeVisible();
  await page.keyboard.press('Escape');
  const zoom = view.locator('.zoom-control span');
  const z0 = await zoom.textContent();
  await view.getByRole('button', { name: 'Zoom in' }).click();
  await expect(zoom).not.toHaveText(z0!);
  await view.getByRole('button', { name: 'Fit diagram' }).click();
  await expect(view.getByRole('button', { name: 'Create' })).toBeVisible();
});

test('"Open board in browser" opens exactly the board in the panel: demo, then the generated board after it changes', async ({ page, context }) => {
  const { view, calls, opened, show } = await mountHost(page, 600, 'ok');
  await show('show_code_map', { board: 'demo' });
  await expect(view.locator('.mcp-header')).toContainText(DEMO, { timeout: 15_000 });
  const open = view.getByRole('button', { name: 'Open board in browser', exact: true });
  await open.click();
  await expect.poll(() => opened.length).toBe(1);
  expect(opened[0]).toMatch(LINK);
  expect(await boardTitleAt(opened[0])).toBe(DEMO);
  await expect(view.getByRole('status')).toContainText('browser');
  // The agent shows a new board in the same panel: the button now opens that one.
  const modelSeen = await show('show_board', { file: generatedFile });
  await expect(view.locator('.mcp-header')).toContainText(GENERATED, { timeout: 15_000 });
  await open.click();
  await expect.poll(() => opened.length).toBe(2);
  expect(opened[1]).toMatch(LINK);
  expect(opened[1]).not.toBe(opened[0]);
  expect(await boardTitleAt(opened[1])).toBe(GENERATED);
  expect(calls).not.toContain('open_local_viewer');
  // The page that opens is the same Code Map with that board, and offers no second "open in browser".
  const tab = await context.newPage();
  await tab.goto(opened[1]);
  await expect(tab.locator('.mcp-header')).toContainText(GENERATED, { timeout: 15_000 });
  await expect(tab.locator('.cm-line', { hasText: MARKERS.body })).toHaveCount(1);
  await expect(tab.getByRole('button', { name: 'Open board in browser' })).toHaveCount(0);
  // Nothing of the board or the link reached the model.
  for (const secret of [MARKERS.body, MARKERS.comment, '127.0.0.1', '/v/']) expect(modelSeen).not.toContain(secret);
});

test('the host refuses the link: the panel says so and offers to open the same board through Code Lens', async ({ page }) => {
  const { view, calls, opened, show } = await mountHost(page, 600, 'refuse');
  await show('show_board', { file: generatedFile });
  await expect(view.locator('.mcp-header')).toContainText(GENERATED, { timeout: 15_000 });
  await view.getByRole('button', { name: 'Open board in browser', exact: true }).click();
  const status = view.getByRole('status');
  await expect(status).toContainText('The app did not open the link');
  if (SHOT) await page.screenshot({ path: join(SHOT, 'compact-600-refused.png'), clip: { x: 0, y: 0, width: 600, height: 760 } });
  expect(opened).toHaveLength(1);
  await view.getByRole('button', { name: 'Open through Code Lens', exact: true }).click();
  await expect(status).toContainText('Code Lens asked the system to open the board');
  expect(calls).toContain('code_lens_open_in_browser');
});

test('a host without link support: one click opens the current board through Code Lens', async ({ page }) => {
  const { view, calls, opened, show } = await mountHost(page, 600, 'absent');
  await show('show_code_map', { board: 'demo' });
  await expect(view.locator('.mcp-header')).toContainText(DEMO, { timeout: 15_000 });
  await view.getByRole('button', { name: 'Open board in browser', exact: true }).click();
  await expect(view.getByRole('status')).toContainText('Code Lens asked the system to open the board');
  expect(calls).toContain('code_lens_open_in_browser');
  expect(opened).toHaveLength(0);
});
