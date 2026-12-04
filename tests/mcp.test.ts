import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

// Real stdio integration: spawns the built server (`npm run build` first) exactly as a host would.
const SERVER = resolve('apps/mcp/dist/index.js');
const DEMO = resolve('fixtures/boards/mcp-demo.fixture.codelens.json');
const UI_URI = 'ui://code-lens/board.html';
const CANARIES = ['CODELENS_CANARY_BEFORE_K4P9Z', 'CODELENS_CANARY_AFTER_M7Q2X', 'CODELENS_CANARY_NOTE_W3R8V'];

let client: Client;
let secrets: string[] = [];

beforeAll(async () => {
  const board = JSON.parse(await readFile(DEMO, 'utf8'));
  // Every non-trivial source line and every note text of the board counts as a secret, not only the canaries.
  const lines = board.analysis.shared.sourceBlobs.flatMap((blob: { sourceText: string }) => blob.sourceText.split(/\r?\n/)).map((line: string) => line.trim()).filter((line: string) => line.length >= 12);
  secrets = [...new Set([...CANARIES, ...lines, ...board.canvas.notes.map((note: { text: string }) => note.text)])];
  client = new Client({ name: 'code-lens-test-host', version: '0.0.0' });
  // CODE_LENS_NO_LAUNCH: open_local_viewer must not start a real browser during tests.
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER], stderr: 'pipe', env: { ...process.env, CODE_LENS_NO_LAUNCH: '1' } as Record<string, string> }));
});
afterAll(async () => { await client?.close(); });

/** What a host may show to the model: content blocks and structuredContent (Claude Code stringifies the latter). */
const modelFacing = (result: { content?: unknown; structuredContent?: unknown }) => JSON.stringify({ content: result.content ?? [], structuredContent: result.structuredContent ?? null });
const leaked = (text: string) => secrets.filter(secret => text.includes(secret));
const viewIdOf = (result: { _meta?: Record<string, unknown> }) => (result._meta?.['code-lens/view'] as { viewId?: string } | undefined)?.viewId;

describe('Code Lens MCP App server (stdio)', () => {
  it('lists the model tool with a UI resource and hides data tools from the model', async () => {
    const { tools } = await client.listTools();
    const show = tools.find(tool => tool.name === 'show_code_map');
    expect((show?._meta as { ui?: { resourceUri?: string } })?.ui?.resourceUri).toBe(UI_URI);
    for (const name of ['code_lens_board_view', 'code_lens_browser_link']) {
      const tool = tools.find(item => item.name === name);
      expect((tool?._meta as { ui?: { visibility?: string[] } })?.ui?.visibility).toEqual(['app']);
    }
  });

  it('serves a self-contained HTML view that carries no board data', async () => {
    const result = await client.readResource({ uri: UI_URI });
    const item = result.contents[0] as { mimeType?: string; text?: string };
    expect(item.mimeType).toBe('text/html;profile=mcp-app');
    expect(item.text).toContain('data-code-lens-mcp-app="map"');
    expect(item.text).not.toContain('missing-build');
    expect(item.text).toContain('code_lens_board_view');
    expect(item.text).not.toMatch(/<script[^>]+src=|<link[^>]+href=["']https?:/i);
    expect(leaked(item.text ?? '')).toEqual([]);
  });

  it('shows the synthetic board with a readable summary and no source in model-facing output', async () => {
    const result = await client.callTool({ name: 'show_code_map', arguments: { board: 'demo' } });
    expect(result.isError).toBeFalsy();
    const text = modelFacing(result);
    expect(text).toContain('Code Lens MCP demo (synthetic)');
    expect(leaked(text)).toEqual([]);
    expect(text).not.toContain(viewIdOf(result) ?? 'missing-view-id');
    expect(viewIdOf(result)).toMatch(/^[A-Za-z0-9_-]{20,}$/);
  });

  it('gives the full board only to the app-only view tool', async () => {
    const shown = await client.callTool({ name: 'show_code_map', arguments: { board: 'demo' } });
    const view = await client.callTool({ name: 'code_lens_board_view', arguments: { viewId: viewIdOf(shown) } });
    expect(view.isError).toBeFalsy();
    expect(JSON.stringify(view.structuredContent)).toContain(CANARIES[1]);
  });

  it('rejects unknown boards and unknown views without echoing input or leaking content', async () => {
    const bad = await client.callTool({ name: 'show_code_map', arguments: { board: '../../secret.codelens.json' } }).catch((error: Error) => ({ isError: true, content: [{ type: 'text', text: error.message }] }));
    expect(bad.isError).toBe(true);
    expect(modelFacing(bad)).not.toContain('secret.codelens');
    const view = await client.callTool({ name: 'code_lens_board_view', arguments: { viewId: 'not-a-real-view-id-0000000' } });
    expect(view.isError).toBe(true);
    expect(leaked(modelFacing(view))).toEqual([]);
  });

  it('does not claim that a view is visible and says so when the client declared no MCP Apps support', async () => {
    const result = await client.callTool({ name: 'show_code_map', arguments: { board: 'demo' } });
    const text = modelFacing(result);
    expect(text).not.toMatch(/is shown in the Code Lens view/i);
    expect(text).toContain('did not declare MCP Apps support'); // this test client sends no io.modelcontextprotocol/ui
    const ui = new Client({ name: 'code-lens-ui-host', version: '0.0.0' }, { capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } } as never });
    await ui.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER], stderr: 'pipe' }));
    try {
      const shown = modelFacing(await ui.callTool({ name: 'show_code_map', arguments: { board: 'demo' } }));
      expect(shown).not.toContain('did not declare');
      expect(shown).toMatch(/not confirm/i);
      // States that the board was sent to the panel; no yes/no question to the user.
      expect(shown).toMatch(/sent to the Code Lens map panel/);
      expect(shown).toMatch(/Do not ask a yes\/no question/);
      expect(shown).not.toMatch(/ask them whether|can you see|do you see/i);
      expect(ui.getInstructions()).not.toMatch(/ask the user\.|ask them whether/i);
    } finally { await ui.close(); }
  });

  it('lets the view fetch the board without result _meta: board key in the result, view key only in the served HTML', async () => {
    const shown = await client.callTool({ name: 'show_code_map', arguments: { board: 'demo' } });
    expect((shown.structuredContent as { board?: string }).board).toBe('demo');
    const html = ((await client.readResource({ uri: UI_URI })).contents[0] as { text: string }).text;
    const viewKey = /<meta name="code-lens-view-key" content="([A-Za-z0-9_-]{20,})">/.exec(html)?.[1];
    expect(viewKey).toBeTruthy();
    expect(modelFacing(shown)).not.toContain(viewKey!);
    const view = await client.callTool({ name: 'code_lens_board_view', arguments: { board: 'demo', viewKey } });
    expect(view.isError).toBeFalsy();
    expect(JSON.stringify(view.structuredContent)).toContain(CANARIES[1]);
    for (const args of [{ board: 'demo' }, { board: 'demo', viewKey: 'wrong-key-000000000000000000' }, { board: '../x', viewKey }]) {
      const refused = await client.callTool({ name: 'code_lens_board_view', arguments: args }).catch((error: Error) => ({ isError: true, content: [{ type: 'text', text: error.message }] }));
      expect(refused.isError).toBe(true);
      expect(leaked(modelFacing(refused))).toEqual([]);
    }
  });

  it('passes focus and Before/After requests to the view without claiming a match or leaking content', async () => {
    const { tools } = await client.listTools();
    const props = (tools.find(tool => tool.name === 'show_code_map')?.inputSchema as { properties?: Record<string, unknown> }).properties ?? {};
    expect(Object.keys(props).sort()).toEqual(['board', 'changes', 'focus']);
    const result = await client.callTool({ name: 'show_code_map', arguments: { board: 'demo', focus: 'UpdateButtonState', changes: 'before' } });
    expect(result.isError).toBeFalsy();
    expect((result.structuredContent as { request?: unknown }).request).toEqual({ focus: 'UpdateButtonState', changes: 'before' });
    const text = modelFacing(result);
    expect(text).toMatch(/does not report whether it matched/);
    expect(leaked(text)).toEqual([]);
    const bad = await client.callTool({ name: 'show_code_map', arguments: { board: 'demo', changes: 'sideways' } }).catch((error: Error) => ({ isError: true, content: [{ type: 'text', text: error.message }] }));
    expect(bad.isError).toBe(true);
  });

  it('opens the offline viewer for own boards with no path, file name or content in the result', async () => {
    const { tools } = await client.listTools();
    const open = tools.find(tool => tool.name === 'open_local_viewer');
    expect(open).toBeTruthy();
    expect(Object.keys((open?.inputSchema as { properties?: Record<string, unknown> }).properties ?? {})).toEqual([]);
    const result = await client.callTool({ name: 'open_local_viewer', arguments: {} });
    expect(result.isError).toBeFalsy();
    const text = modelFacing(result);
    expect(text).toMatch(/cannot confirm/i);
    expect(text).toMatch(/not sent to this chat/i);
    expect(text).not.toMatch(/[A-Za-z]:\\|\/Users\/|viewer\.html|file:/i);
    expect(leaked(text)).toEqual([]);
  });

  it('opens a loopback-only browser fallback bound to the view', async () => {
    const shown = await client.callTool({ name: 'show_code_map', arguments: { board: 'demo' } });
    const link = await client.callTool({ name: 'code_lens_browser_link', arguments: { viewId: viewIdOf(shown) } });
    const url = (link.structuredContent as { url: string }).url;
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v\/[A-Za-z0-9_-]{20,}\/$/);
    const page = await fetch(url);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('data-code-lens-mcp-app');
    expect(await (await fetch(`${url}board.json`)).text()).toContain(CANARIES[0]);
    expect((await fetch(url.replace(/\/v\/[^/]+\//, '/v/wrong-token-000000000000000/'))).status).toBe(404);
    const origin = new URL(url);
    const { request } = await import('node:http');
    const status = await new Promise<number>((done, fail) => request({ host: '127.0.0.1', port: origin.port, path: origin.pathname, headers: { host: 'evil.example' } }, response => done(response.statusCode ?? 0)).on('error', fail).end());
    expect(status).toBe(403);
  });

  it('opens the shown board in the browser through Code Lens only for a valid view; no path, URL or command from input', async () => {
    const { tools } = await client.listTools();
    const tool = tools.find(item => item.name === 'code_lens_open_in_browser');
    expect((tool?._meta as { ui?: { visibility?: string[] } })?.ui?.visibility).toEqual(['app']);
    expect(Object.keys((tool?.inputSchema as { properties?: object })?.properties ?? {}).sort()).toEqual(['board', 'viewId', 'viewKey']);
    const shown = await client.callTool({ name: 'show_code_map', arguments: { board: 'demo' } });
    const opened = await client.callTool({ name: 'code_lens_open_in_browser', arguments: { viewId: viewIdOf(shown), url: 'https://evil.example/', path: 'C:\\Windows\\System32\\calc.exe' } });
    expect(opened.isError).toBeFalsy();
    const url = (opened.structuredContent as { url: string }).url;
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v\/[A-Za-z0-9_-]{20,}\/$/);
    expect(await (await fetch(`${url}board.json`)).text()).toContain(CANARIES[0]);
    const text = JSON.stringify(opened.content);
    for (const secret of ['127.0.0.1', '/v/', 'evil', 'calc', ...CANARIES]) expect(text).not.toContain(secret);
    for (const ref of [{}, { viewId: 'not-a-view' }, { board: 'demo' }, { board: 'demo', viewKey: 'wrong' }, { board: '../../etc', viewKey: 'x' }]) {
      const refused = await client.callTool({ name: 'code_lens_open_in_browser', arguments: ref });
      expect(refused.isError).toBe(true);
      expect(refused.structuredContent).toBeUndefined();
    }
  });
});
