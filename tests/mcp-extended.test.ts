import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { repoFingerprint, tempBase } from './support/gitFixture';
import { EXT_MARKERS, pricingAnalysis, pricingRepo, writeDraft } from './support/extendedFixture';

// Normal vs extended board of the same synthetic diff, through show_board (real stdio server, generator, validator).
// Extended is what the agent builds only when the user explicitly asks for it: extra unchanged context, line notes,
// a side frame of real class relations (inherits / owns, each proved by a declaration line) and a "not shown" list.
const SERVER = resolve(process.env.CODE_LENS_MCP_SERVER ?? 'apps/mcp/dist/index.js');
let client: Client;
let drafts = '';
let repo = '';
let fingerprint = '';
type Board = { analysis: { views: { codeMap: { frames: Array<{ id: string; placement?: string; limitations: string[] }>; cards: Array<{ id: string; role: string; methodChange: string; frameId: string }>; edges: Array<{ id: string; kind: string; epistemicStatus: string }>; notes: unknown[] } } } };
const text = (result: { content?: unknown }) => ((result.content as Array<{ text?: string }>)?.[0]?.text ?? '');

beforeAll(async () => {
  repo = pricingRepo();
  fingerprint = repoFingerprint(repo);
  client = new Client({ name: 'code-lens-extended-test', version: '0.0.0' }, { capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } } as never });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER], cwd: tempBase('neutral cwd'), stderr: 'pipe', env: { ...process.env, CODE_LENS_NO_LAUNCH: '1', CODE_LENS_DATA_DIR: tempBase('extended data') } as Record<string, string> }));
  drafts = /Drafts folder: (.+)/.exec(text(await client.callTool({ name: 'get_board_recipe', arguments: {} })))![1].trim();
});
afterAll(async () => { await client?.close(); });

async function build(file: string, analysis: object): Promise<{ board: Board; facing: string }> {
  writeDraft(drafts, file, analysis);
  const shown = await client.callTool({ name: 'show_board', arguments: { file } });
  expect(shown.isError, text(shown)).toBeFalsy();
  const viewId = (shown._meta?.['code-lens/view'] as { viewId: string }).viewId;
  const view = await client.callTool({ name: 'code_lens_board_view', arguments: { viewId } });
  return { board: (view.structuredContent as { board: Board }).board, facing: JSON.stringify({ content: shown.content, structuredContent: shown.structuredContent }) };
}

describe('normal and extended boards of one diff', () => {
  it('the recipe explains both modes; extended only on explicit request', async () => {
    const recipe = text(await client.callTool({ name: 'get_board_recipe', arguments: {} }));
    expect(recipe).toMatch(/extended board/i);
    expect(recipe).toMatch(/only when the user explicitly asks/i);
    expect(recipe).toContain('"placement": "side"');
    expect(recipe).toMatch(/inherits/);
    expect(recipe).toMatch(/owns/);
  });

  it('normal: the changed flow and its trigger only; no side frame and no class relations', async () => {
    const { board } = await build('normal.json', pricingAnalysis(repo, false));
    const map = board.analysis.views.codeMap;
    expect(map.frames.map(frame => frame.placement ?? 'flow')).toEqual(['flow']);
    expect(map.cards.map(card => card.id).sort()).toEqual(['c-apply', 'c-checkout']);
    expect(map.edges.filter(edge => edge.kind === 'inherits' || edge.kind === 'owns')).toEqual([]);
    expect(map.notes).toEqual([]);
  });

  it('extended: unchanged helper, line notes, a side frame with proved inherits/owns, and what was left out', async () => {
    const { board, facing } = await build('extended.json', pricingAnalysis(repo, true));
    const map = board.analysis.views.codeMap;
    expect(map.frames[0]).toMatchObject({ id: 'f-classes', placement: 'side' });
    expect(map.cards.find(card => card.id === 'c-total')).toMatchObject({ role: 'context', methodChange: 'unchanged' });
    expect(map.cards.filter(card => card.frameId === 'f-classes').map(card => card.id).sort()).toEqual(['k-cart', 'k-discount', 'k-rule']);
    const relations = map.edges.filter(edge => edge.kind === 'inherits' || edge.kind === 'owns');
    expect(relations.map(edge => `${edge.kind}:${edge.epistemicStatus}`).sort()).toEqual(['inherits:source_resolved', 'inherits:source_resolved', 'owns:source_resolved', 'owns:source_resolved']);
    expect(map.notes.length).toBe(2);
    expect(map.frames.find(frame => frame.id === 'f-price')!.limitations.some(line => /^Not shown:/.test(line))).toBe(true);
    for (const secret of [EXT_MARKERS.body, EXT_MARKERS.note, 'extends PriceRule', 'new VolumeDiscount']) expect(facing).not.toContain(secret);
  });

  it('a relation the declaration line does not prove is refused (no invented hierarchy)', async () => {
    const analysis = pricingAnalysis(repo, true) as { codeMap: { frames: Array<{ edges: Array<Record<string, unknown>> }> } };
    // "Cart inherits PriceRule": the Cart declaration line does not name PriceRule.
    const cartLine = analysis.codeMap.frames[0].edges.find(edge => edge.id === 'r-owns')!.callsiteLine as number;
    analysis.codeMap.frames[0].edges.push({ id: 'r-fake', side: 'after', from: 'k-cart', to: 'k-rule', callsiteLine: cartLine - 2, kind: 'inherits', changeKind: 'unchanged', epistemicStatus: 'source_resolved' });
    writeDraft(drafts, 'fake.json', analysis);
    const refused = await client.callTool({ name: 'show_board', arguments: { file: 'fake.json' } });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toMatch(/r-fake line does not name PriceRule/);
  });

  it('never changes the analysed repository', () => { expect(repoFingerprint(repo)).toBe(fingerprint); });
});
