import { existsSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { validateBoard } from '@code-lens/report-schema';
import { agentWritesAnalysis, changedRepo, MARKERS, repoFingerprint, secretsOf, tempBase } from './support/gitFixture';

// "Make a board of my changes", end to end over real stdio, on a synthetic Git repository only: the agent follows the
// packaged recipe, writes compact analysis into the Code Lens drafts folder and calls show_board with the file name;
// the server builds the ordinary board (packages/analysis generator + report-schema validator) and the view fetches it through
// the same app-only tool as the demo. CODE_LENS_MCP_SERVER points the test at an unpacked package.
const SERVER = resolve(process.env.CODE_LENS_MCP_SERVER ?? 'apps/mcp/dist/index.js');
const UI_URI = 'ui://code-lens/board.html';
const dataDir = tempBase('data dir');
let client: Client;
let viewKey = '';
let drafts = '';
let repo = '';

beforeAll(async () => {
  repo = changedRepo();
  client = new Client({ name: 'code-lens-board-test', version: '0.0.0' }, { capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } } as never });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER], cwd: tempBase('neutral cwd'), stderr: 'pipe', env: { ...process.env, CODE_LENS_NO_LAUNCH: '1', CODE_LENS_DATA_DIR: dataDir } as Record<string, string> }));
  const html = ((await client.readResource({ uri: UI_URI })).contents[0] as { text: string }).text;
  viewKey = /name="code-lens-view-key" content="([^"]+)"/.exec(html)?.[1] ?? '';
});
afterAll(async () => { await client?.close(); });

const modelFacing = (result: { content?: unknown; structuredContent?: unknown }) => JSON.stringify({ content: result.content ?? [], structuredContent: result.structuredContent ?? null });
const text = (result: { content?: unknown }) => ((result.content as Array<{ text?: string }>)?.[0]?.text ?? '');

describe('agent-built board shown in the Code Lens map (stdio)', () => {
  it('offers the recipe and show_board to the model; no separate Git view or projection tools', async () => {
    const { tools } = await client.listTools();
    const names = tools.map(tool => tool.name);
    expect(names).toEqual(expect.arrayContaining(['get_board_recipe', 'show_board', 'show_code_map', 'code_lens_board_view']));
    for (const gone of ['show_git_changes', 'code_lens_git_view', 'code_lens_git_open_full']) expect(names).not.toContain(gone);
    const show = tools.find(tool => tool.name === 'show_board');
    expect((show?._meta as { ui?: { resourceUri?: string } })?.ui?.resourceUri).toBe(UI_URI);
    expect(Object.keys((show?.inputSchema as { properties?: object }).properties ?? {})).toEqual(['file']);
    expect(client.getInstructions()).toMatch(/get_board_recipe/);
    expect(client.getInstructions()).toMatch(/show_board/);
  });

  it('the recipe names the drafts folder and carries the real analysis contract', async () => {
    const recipe = await client.callTool({ name: 'get_board_recipe', arguments: {} });
    const body = text(recipe);
    drafts = /Drafts folder: (.+)/.exec(body)?.[1]?.trim() ?? '';
    expect(drafts).toBe(join(dataDir, 'drafts'));
    for (const part of ['codeMap', 'callsiteLine', 'git --no-optional-locks show HEAD:', 'show_board', 'sections']) expect(body).toContain(part);
    expect(body).not.toMatch(/installation\.json|apps\/cli\/dist/);
  });

  it('builds the ordinary validated board from the agent analysis and gives the model only title and counts', async () => {
    const before = repoFingerprint(repo);
    const { fileName, analysis } = agentWritesAnalysis(repo, drafts);
    const secrets = secretsOf(analysis);
    const shown = await client.callTool({ name: 'show_board', arguments: { file: fileName } });
    expect(shown.isError, text(shown)).toBeFalsy();
    const facing = modelFacing(shown);
    expect(facing).toContain('Cart discount (synthetic working changes)');
    expect(secrets.filter(secret => facing.includes(secret))).toEqual([]);
    expect(facing).not.toContain(repo);
    const structured = shown.structuredContent as { board: string; frames: number; cards: number; edges: number; synthetic?: boolean };
    expect(structured).toMatchObject({ frames: 1, cards: 3, edges: 3 });
    expect(structured.synthetic).toBeFalsy();
    const viewId = (shown._meta?.['code-lens/view'] as { viewId?: string } | undefined)?.viewId;
    expect(facing).not.toContain(viewId);
    // The view gets the full board through the app-only tool (view id, or board key + view key).
    for (const ref of [{ viewId }, { board: structured.board, viewKey }]) {
      const view = await client.callTool({ name: 'code_lens_board_view', arguments: ref });
      const board = (view.structuredContent as { board: { format: string; analysis: { snapshot: { scope: string }; shared: { sourceBlobs: Array<{ sourceText: string }> } } } }).board;
      expect(board.format).toBe('code-lens-board');
      expect(board.analysis.snapshot.scope).toBe('working');
      expect(board.analysis.shared.sourceBlobs.some(blob => blob.sourceText.includes(MARKERS.body))).toBe(true);
    }
    expect((await client.callTool({ name: 'code_lens_board_view', arguments: { board: structured.board } })).isError).toBe(true);
    // The board file is saved locally, valid, with the analysis unchanged by the view.
    const saved = readdirSync(join(dataDir, 'boards')).filter(name => name.endsWith('.codelens.json'));
    expect(saved).toHaveLength(1);
    await validateBoard(JSON.parse(readFileSync(join(dataDir, 'boards', saved[0]), 'utf8')));
    expect(repoFingerprint(repo)).toBe(before);
  });

  it('reads only plain file names inside the drafts folder and reports problems without content', async () => {
    const outside = join(tempBase('outside'), 'x.json');
    writeFileSync(outside, '{}');
    for (const file of ['../x.json', outside, 'sub/x.json', 'missing.json', 'x.txt', '']) {
      const result = await client.callTool({ name: 'show_board', arguments: { file } }).catch(error => ({ isError: true, content: [{ type: 'text', text: String(error) }] }));
      expect(result.isError, file).toBe(true);
    }
    // A symlink inside the drafts folder pointing elsewhere is refused.
    try { symlinkSync(outside, join(drafts, 'link.json')); } catch { /* symlinks need privileges on Windows */ }
    if (existsSync(join(drafts, 'link.json'))) expect((await client.callTool({ name: 'show_board', arguments: { file: 'link.json' } })).isError).toBe(true);
    // Invalid analysis: the error explains the problem but never echoes source text.
    const { analysis } = agentWritesAnalysis(repo, drafts, 'broken.json');
    (analysis.codeMap.frames[0].edges[1] as { callsiteLine: number }).callsiteLine = 1;
    writeFileSync(join(drafts, 'broken.json'), JSON.stringify(analysis));
    const broken = await client.callTool({ name: 'show_board', arguments: { file: 'broken.json' } });
    expect(broken.isError).toBe(true);
    expect(text(broken)).toMatch(/not valid|outside captured|does not name/i);
    expect(secretsOf(analysis).filter(secret => modelFacing(broken).includes(secret))).toEqual([]);
  });
});
