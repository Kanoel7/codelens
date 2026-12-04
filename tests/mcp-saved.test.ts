import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { agentWritesAnalysis, changedRepo, MARKERS, repoFingerprint, secretsOf, tempBase } from './support/gitFixture';

// "Show yesterday's board" / "Open the discount board and go to discount()": saved boards reopen from the chat without
// rebuilding, after the MCP process restarted and the drafts are gone, including a board saved by 0.6.0. Synthetic data only.
const SERVER = resolve(process.env.CODE_LENS_MCP_SERVER ?? 'apps/mcp/dist/index.js');
const OLD_BOARD = resolve('fixtures/boards/shop-availability.fixture.codelens.json'); // a board as 0.6.0 saved it (project synthetic-shop)
const TZ = 'Europe/Bratislava';
const dataDir = tempBase('saved boards');
const caps = { capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } } as never };
const start = async (data = dataDir) => {
  const client = new Client({ name: 'code-lens-saved-test', version: '0.0.0' }, caps);
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER], cwd: tempBase('neutral cwd'), stderr: 'pipe', env: { ...process.env, CODE_LENS_NO_LAUNCH: '1', CODE_LENS_DATA_DIR: data } as Record<string, string> }));
  return client;
};
const text = (result: { content?: unknown }) => ((result.content as Array<{ text?: string }>)?.[0]?.text ?? '');
const modelFacing = (result: { content?: unknown; structuredContent?: unknown }) => JSON.stringify({ content: result.content ?? [], structuredContent: result.structuredContent ?? null });
const viewIdOf = (result: { _meta?: Record<string, unknown> }) => (result._meta?.['code-lens/view'] as { viewId?: string } | undefined)?.viewId;

let client: Client;
let repo = '';
let fingerprint = '';
let secrets: string[] = [];

/** The scripted agent builds a board of the synthetic change under a given meaningful title and project name. */
async function build(c: Client, drafts: string, file: string, title: string, project = 'synthetic-shop') {
  const { analysis } = agentWritesAnalysis(repo, drafts, file);
  const named = { ...analysis, title, repository: { ...analysis.repository, name: project } };
  writeFileSync(join(drafts, file), JSON.stringify(named));
  secrets = [...new Set([...secrets, ...secretsOf(analysis)])];
  const shown = await c.callTool({ name: 'show_board', arguments: { file } });
  expect(shown.isError, text(shown)).toBeFalsy();
  return shown;
}

beforeAll(async () => {
  repo = changedRepo('saved');
  fingerprint = repoFingerprint(repo);
  const first = await start();
  const recipe = await first.callTool({ name: 'get_board_recipe', arguments: {} });
  const drafts = /Drafts folder: (.+)/.exec(text(recipe))![1].trim();
  await build(first, drafts, 'a.json', 'Cart discount above 100');
  await build(first, drafts, 'b.json', 'Checkout total rounding');
  await build(first, drafts, 'c.json', 'Invoice tax lines', 'synthetic-billing');
  // A generic name is refused: the agent must name the board by the behaviour it shows.
  const generic = agentWritesAnalysis(repo, drafts, 'generic.json').analysis;
  writeFileSync(join(drafts, 'generic.json'), JSON.stringify({ ...generic, title: 'My changes' }));
  const refused = await first.callTool({ name: 'show_board', arguments: { file: 'generic.json' } });
  expect(refused.isError).toBe(true);
  expect(text(refused)).toMatch(/meaningful title/i);
  await first.close();
  // The discount board was made "yesterday"; a board saved by 0.6.0 sits next to them; the drafts are gone.
  const boards = join(dataDir, 'boards');
  for (const name of readdirSync(boards)) {
    const board = JSON.parse(readFileSync(join(boards, name), 'utf8'));
    if (board.title === 'Cart discount above 100') writeFileSync(join(boards, name), JSON.stringify({ ...board, createdAt: new Date(Date.now() - 24 * 3600_000).toISOString() }));
  }
  copyFileSync(OLD_BOARD, join(boards, 'shop-availability-fixture.codelens.json'));
  rmSync(drafts, { recursive: true, force: true });
  client = await start();
});
afterAll(async () => { await client?.close(); });

describe('reopening saved boards from the chat (new MCP process, no drafts)', () => {
  it('offers open_saved_board as a model tool with the map view, no path argument', async () => {
    const { tools } = await client.listTools();
    const open = tools.find(tool => tool.name === 'open_saved_board');
    expect(open).toBeTruthy();
    expect((open?._meta as { ui?: { resourceUri?: string } })?.ui?.resourceUri).toBe('ui://code-lens/board.html');
    const props = Object.keys((open?.inputSchema as { properties?: object }).properties ?? {});
    expect(props).toEqual(expect.arrayContaining(['query', 'project', 'day', 'timezone', 'focus', 'changes', 'id']));
    expect(props.some(name => /path|file|dir/i.test(name))).toBe(false);
    expect(client.getInstructions()).toMatch(/open_saved_board/);
  });

  it('"yesterday\'s board, go to discount": opens the right board with a fresh view id and passes the focus to the view', async () => {
    const shown = await client.callTool({ name: 'open_saved_board', arguments: { project: 'synthetic-shop', day: 'yesterday', timezone: TZ, focus: 'discount' } });
    expect(shown.isError, text(shown)).toBeFalsy();
    const viewId = viewIdOf(shown);
    expect(viewId).toBeTruthy();
    expect((shown.structuredContent as { title?: string }).title).toBe('Cart discount above 100');
    expect((shown.structuredContent as { request?: { focus?: string } }).request?.focus).toBe('discount');
    expect(text(shown)).not.toMatch(/was found|found the method|now shows|focused on/i); // the server does not claim the method was found
    expect(text(shown)).toMatch(/does not report whether it matched/);
    const view = await client.callTool({ name: 'code_lens_board_view', arguments: { viewId } });
    const board = (view.structuredContent as { board: { title: string; analysis: { views: { codeMap: { cards: Array<{ methodId: string }> } } } } }).board;
    expect(board.title).toBe('Cart discount above 100');
    expect(JSON.stringify(board)).toContain(MARKERS.body);
    const facing = modelFacing(shown);
    for (const secret of [...secrets, dataDir, 'boards\\', '127.0.0.1', '/v/']) expect(facing).not.toContain(secret);
  });

  it('by name words in either language order: "rounding" opens the checkout board; the 0.6.0 board opens by its title', async () => {
    const rounding = await client.callTool({ name: 'open_saved_board', arguments: { project: 'synthetic-shop', query: 'rounding total' } });
    expect((rounding.structuredContent as { title?: string }).title).toBe('Checkout total rounding');
    expect(viewIdOf(rounding)).toBeTruthy();
    const old = await client.callTool({ name: 'open_saved_board', arguments: { project: 'synthetic-shop', query: 'shop availability' } });
    expect(old.isError, text(old)).toBeFalsy();
    expect((old.structuredContent as { title?: string }).title).toBe('Shop availability');
  });

  it('several matches: no board is opened silently; short choices (title, date, id) and opening by id', async () => {
    const both = await client.callTool({ name: 'open_saved_board', arguments: { project: 'synthetic-shop', timezone: TZ } });
    for (const result of [both]) {
      expect(viewIdOf(result)).toBeUndefined();
      const choices = (result.structuredContent as { choices?: Array<{ id: string; title: string; created: string }> }).choices ?? [];
      expect(choices.length).toBeGreaterThanOrEqual(2);
      expect(choices.length).toBeLessThanOrEqual(5);
      expect(text(result)).toMatch(/which/i);
      const facing = modelFacing(result);
      for (const secret of [...secrets, dataDir, '.codelens.json']) expect(facing).not.toContain(secret);
      const pick = choices.find(choice => choice.title === 'Checkout total rounding')!;
      const opened = await client.callTool({ name: 'open_saved_board', arguments: { id: pick.id } });
      expect((opened.structuredContent as { title?: string }).title).toBe('Checkout total rounding');
      expect(viewIdOf(opened)).toBeTruthy();
    }
    // "The latest board" is explicit: newest of the project.
    const latest = await client.callTool({ name: 'open_saved_board', arguments: { project: 'synthetic-shop', latest: true } });
    expect((latest.structuredContent as { title?: string }).title).toBe('Checkout total rounding');
  });

  it('nothing matches, or another project: no view and a short honest answer', async () => {
    const none = await client.callTool({ name: 'open_saved_board', arguments: { project: 'synthetic-shop', query: 'payroll export' } });
    expect(viewIdOf(none)).toBeUndefined();
    expect(text(none)).toMatch(/no saved code lens board/i);
    const other = await client.callTool({ name: 'open_saved_board', arguments: { project: 'unknown-project', query: 'discount' } });
    expect(viewIdOf(other)).toBeUndefined();
    expect(text(other)).toMatch(/no saved code lens board/i);
    expect(modelFacing(other)).not.toContain('Cart discount above 100'); // boards of other projects are not listed
  });

  it('project unknown and boards of several projects match: asks which project instead of guessing', async () => {
    const latest = await client.callTool({ name: 'open_saved_board', arguments: {} });
    for (const result of [latest]) {
      expect(viewIdOf(result)).toBeUndefined();
      const projects = (result.structuredContent as { projects?: string[] }).projects ?? [];
      expect(projects.sort()).toEqual(['synthetic-billing', 'synthetic-shop']);
      expect(text(result)).toMatch(/which project/i);
    }
    // A query that matches one board only is unambiguous even without a project.
    const tax = await client.callTool({ name: 'open_saved_board', arguments: { query: 'invoice tax' } });
    expect((tax.structuredContent as { title?: string }).title).toBe('Invoice tax lines');
  });

  it('"my last board": with the project of the working folder opens that project\'s newest board and names the project', async () => {
    const billing = await client.callTool({ name: 'open_saved_board', arguments: { project: 'synthetic-billing', latest: true } });
    expect(billing.isError, text(billing)).toBeFalsy();
    expect(billing.structuredContent).toMatchObject({ title: 'Invoice tax lines', project: 'synthetic-billing' });
    expect(text(billing)).toContain('Project: synthetic-billing.');
    expect(text(billing)).not.toMatch(/No project was given/);
    const shop = await client.callTool({ name: 'open_saved_board', arguments: { project: 'synthetic-shop', latest: true } });
    expect(shop.structuredContent).toMatchObject({ title: 'Checkout total rounding', project: 'synthetic-shop' });
    for (const result of [billing, shop]) for (const secret of [...secrets, dataDir, '.codelens.json', '127.0.0.1', '/v/']) expect(modelFacing(result)).not.toContain(secret);
  });

  it('"my last board" without a project (chat without a folder): several projects -> nothing opened, list of projects', async () => {
    const latest = await client.callTool({ name: 'open_saved_board', arguments: { latest: true } });
    expect(viewIdOf(latest)).toBeUndefined();
    expect(((latest.structuredContent as { projects?: string[] }).projects ?? []).sort()).toEqual(['synthetic-billing', 'synthetic-shop']);
    expect(text(latest)).toMatch(/which project/i);
  });

  it('"my last board" without a project and boards of one project only: opens it and the result names the project', async () => {
    const solo = tempBase('one project data');
    mkdirSync(join(solo, 'boards'), { recursive: true });
    copyFileSync(OLD_BOARD, join(solo, 'boards', 'shop-availability-fixture.codelens.json'));
    const single = await start(solo);
    try {
      const opened = await single.callTool({ name: 'open_saved_board', arguments: { latest: true } });
      expect(opened.isError, text(opened)).toBeFalsy();
      expect(viewIdOf(opened)).toBeTruthy();
      expect(opened.structuredContent).toMatchObject({ title: 'Shop availability', project: 'synthetic-shop' });
      expect(text(opened)).toContain('Project: synthetic-shop.');
      expect(text(opened)).toMatch(/No project was given: tell the user which project/);
      const facing = modelFacing(opened);
      for (const secret of [solo, '.codelens.json', '127.0.0.1', '/v/', 'ShopWidget.cpp']) expect(facing).not.toContain(secret);
    } finally { await single.close(); }
  });

  it('only validated boards from the boards folder: ids are plain names, links and broken files are refused', async () => {
    for (const id of ['..\\..\\x', '../x', 'C:\\x', 'a/b']) {
      const bad = await client.callTool({ name: 'open_saved_board', arguments: { id } });
      expect(viewIdOf(bad)).toBeUndefined();
    }
    writeFileSync(join(dataDir, 'boards', 'broken.codelens.json'), '{"format":"code-lens-board","title":"Broken cart board"}');
    const broken = await client.callTool({ name: 'open_saved_board', arguments: { project: 'synthetic-shop', query: 'broken' } });
    expect(viewIdOf(broken)).toBeUndefined();
  });

  it('never changes the analysed repository', () => { expect(repoFingerprint(repo)).toBe(fingerprint); });
});
