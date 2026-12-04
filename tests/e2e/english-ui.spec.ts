import { mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type FrameLocator, type Locator, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { tempBase } from '../support/gitFixture';

// One English interface on every surface Code Lens draws, whatever the host, browser or old saved setting says:
// a Russian browser locale, Accept-Language: ru and the old stored `code-lens.lang = ru` must not switch anything.
// The user's own data (board title, notes) is shown exactly as written, Russian included. Host = simulated host
// (real AppBridge + real stdio server), not a live Claude/Codex window.
test.use({ locale: 'ru-RU', extraHTTPHeaders: { 'Accept-Language': 'ru-RU,ru;q=0.9' } });

const SERVER = resolve(process.env.CODE_LENS_MCP_SERVER ?? 'apps/mcp/dist/index.js');
const VIEWER = resolve(process.env.CODE_LENS_VIEWER ?? 'apps/mcp/dist/ui/viewer.html');
const FIXTURE = resolve('fixtures/boards/shop-availability.fixture.codelens.json');
const USER_TITLE = 'Доска пользователя: оплата корзины';
const USER_NOTE = 'Заметка пользователя: проверить скидку';
const CYRILLIC = /[\u0400-\u04FF]/;
const SHOT = process.env.CODE_LENS_SHOT ?? '.tmp/screenshots';

/** The synthetic fixture with a Russian title and a Russian note of the user's own. */
async function userBoard() {
  const board = JSON.parse(await readFile(FIXTURE, 'utf8'));
  board.title = USER_TITLE;
  board.canvas = { ...board.canvas, notes: [{ id: 'n-user-ru', x: 40, y: 40, text: USER_NOTE }] };
  return board;
}
const oldRussianSetting = (page: Page) => page.addInitScript(() => { try { localStorage.setItem('code-lens.lang', 'ru'); } catch { /* opaque origin */ } });

/** Every visible text and accessible name/tooltip/placeholder of the interface, minus the user's own data. */
async function interfaceText(root: Locator, userData: string[] = []) {
  const parts = await root.evaluate(el => {
    const out = [(el as HTMLElement).innerText];
    for (const node of el.querySelectorAll('*')) for (const attr of ['aria-label', 'title', 'placeholder', 'alt', 'aria-description']) { const v = node.getAttribute(attr); if (v) out.push(v); }
    return out;
  });
  let text = parts.join('\n');
  for (const value of userData) text = text.split(value).join('');
  return text;
}
async function expectNoRussian(root: Locator, userData: string[] = []) {
  const text = await interfaceText(root, userData);
  const lines = text.split('\n').filter(line => CYRILLIC.test(line));
  expect(lines, 'interface strings in Russian').toEqual([]);
}

test('offline viewer: English picker, error and board chrome; the Russian title stays as written', async ({ page }) => {
  await oldRussianSetting(page);
  await page.goto(pathToFileURL(VIEWER).href);
  await expect(page.getByRole('heading', { name: 'Open your Code Lens board' })).toBeVisible();
  await expectNoRussian(page.locator('body'));
  await page.locator('input[type=file]').setInputFiles({ name: 'notes.codelens.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":"world"}') });
  await expect(page.getByRole('alert')).toContainText('not a Code Lens board');
  await expectNoRussian(page.locator('body'));
  await page.locator('input[type=file]').setInputFiles({ name: 'user.codelens.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(await userBoard())) });
  await expect(page.locator('.mcp-title')).toHaveText(USER_TITLE, { timeout: 15_000 });
  await expect(page.getByText(USER_NOTE, { exact: true })).toBeVisible();
  for (const name of ['Find method (Ctrl+F)', 'Save a copy', 'Open another file', 'Show changes']) await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  await page.keyboard.press('Control+f');
  await expect(page.getByRole('searchbox', { name: 'Find a method or frame' })).toBeFocused();
  await page.getByRole('searchbox').fill('NoSuchMethodHere');
  await page.getByRole('searchbox').press('Enter');
  await expect(page.locator('.mcp-find-result')).toHaveText('Not found');
  await expectNoRussian(page.locator('body'), [USER_TITLE, USER_NOTE]);
});

let client: Client;
let hostScript: string;
test.describe('host panel', () => {
  test.beforeAll(async () => {
    client = new Client({ name: 'code-lens-sim-host', version: '0.0.0' }, { capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } } as never });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER], cwd: tempBase('neutral'), stderr: 'pipe', env: { ...process.env, CODE_LENS_NO_LAUNCH: '1', CODE_LENS_DATA_DIR: tempBase('data') } as Record<string, string> }));
    const bundle = await build({
      stdin: { contents: "import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge'; window.__codeLensHost = { AppBridge, PostMessageTransport };", resolveDir: resolve('.'), loader: 'ts' },
      bundle: true, platform: 'browser', format: 'iife', write: false, logLevel: 'error',
    });
    hostScript = bundle.outputFiles[0].text;
  });
  test.afterAll(async () => { await client?.close(); });

  /** A narrow sandboxed side panel (no storage, Russian navigator) whose host refuses links. */
  async function mount(page: Page): Promise<{ view: FrameLocator; send: (result: unknown, args?: Record<string, unknown>) => Promise<void> }> {
    const html = ((await client.readResource({ uri: 'ui://code-lens/board.html' })).contents[0] as { text: string }).text;
    await page.exposeFunction('__hostCallTool', (params: { name: string; arguments?: Record<string, unknown> }) => client.callTool(params));
    const origin = 'https://code-lens-sim-host.test/';
    await page.route(`${origin}**`, route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><body style="margin:0"><iframe id="view" sandbox="allow-scripts" style="width:600px;height:760px;border:0"></iframe><script>${hostScript}</script></body></html>` }));
    await page.goto(origin);
    await page.evaluate(async html => {
      const { AppBridge, PostMessageTransport } = (window as any).__codeLensHost;
      const iframe = document.getElementById('view') as HTMLIFrameElement;
      const bridge = new AppBridge(null, { name: 'sim-host', version: '0.0.0' }, { serverTools: {}, openLinks: {} });
      bridge.oncalltool = async (params: unknown) => (window as any).__hostCallTool(params);
      bridge.onopenlink = async () => ({ isError: true });
      (window as any).__bridge = bridge;
      await bridge.connect(new PostMessageTransport(iframe.contentWindow!, iframe.contentWindow!));
      await new Promise<void>(done => { bridge.oninitialized = () => done(); iframe.srcdoc = html; });
    }, html);
    const send = (result: unknown, args: Record<string, unknown> = {}) => page.evaluate(async ({ result, args }) => { const bridge = (window as any).__bridge; await bridge.sendToolInput({ arguments: args }); await bridge.sendToolResult(result); }, { result, args });
    return { view: page.frameLocator('#view'), send };
  }

  test('embedded panel and its browser page are English, including the refusal and error screens', async ({ page, context }) => {
    await page.setViewportSize({ width: 800, height: 820 });
    const { view, send } = await mount(page);
    // A refused tool call: the panel's own error screen.
    await send({ isError: true, content: [{ type: 'text', text: 'refused' }] });
    await expect(view.getByRole('status')).toContainText('Code Lens did not open the board');
    await expectNoRussian(view.locator('body'));
    const args = { board: 'demo' };
    await send(await client.callTool({ name: 'show_code_map', arguments: args }), args);
    await expect(view.locator('.mcp-header')).toContainText('Code Lens MCP demo (synthetic)', { timeout: 15_000 });
    await expect(view.locator('.cm-card').first()).toBeVisible();
    for (const name of ['Find method (Ctrl+F)', 'Open board in browser', 'Expand', 'Show changes', 'Create']) await expect(view.getByRole('button', { name, exact: true })).toBeVisible();
    await expectNoRussian(view.locator('body'));
    await mkdir(SHOT, { recursive: true });
    await page.screenshot({ path: join(SHOT, 'english-panel-600.png'), clip: { x: 0, y: 0, width: 600, height: 760 } });
    // The host refuses the link: the explanation and the second way are English.
    await view.getByRole('button', { name: 'Open board in browser', exact: true }).click();
    await expect(view.getByRole('status')).toContainText('did not open the link');
    await expect(view.getByRole('button', { name: 'Open through Code Lens', exact: true })).toBeVisible();
    await expectNoRussian(view.locator('body'));
    await view.getByRole('button', { name: 'Hide message', exact: true }).click();
    // Edit once: the "not saved" chip and its explanation.
    await view.locator('.cm-canvas').dblclick({ position: { x: 30, y: 640 } });
    await expect(view.locator('.mcp-dirty')).toHaveAccessibleName(/not saved/i);
    await expectNoRussian(view.locator('body'));
    // The same board in the local browser page (loopback), with a Russian browser.
    const link = await client.callTool({ name: 'code_lens_browser_link', arguments: { board: 'demo', viewKey: /name="code-lens-view-key" content="([^"]+)"/.exec(((await client.readResource({ uri: 'ui://code-lens/board.html' })).contents[0] as { text: string }).text)![1] } });
    const url = (link.structuredContent as { url: string }).url;
    const tab = await context.newPage();
    await tab.addInitScript(() => localStorage.setItem('code-lens.lang', 'ru'));
    await tab.goto(url);
    await expect(tab.locator('.cm-card').first()).toBeVisible({ timeout: 15_000 });
    await expect(tab.getByRole('button', { name: 'Save board', exact: true })).toBeVisible();
    await expectNoRussian(tab.locator('body'));
  });
});
