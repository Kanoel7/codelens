#!/usr/bin/env node
// Code Lens MCP App server. stdio transport. Shows Code Lens boards in the Code Map view (the same CodeMapView as the
// web app): the bundled synthetic demo board, or a board the agent built from its analysis of the user's changes.
// Privacy rule: board content (source, notes, canvas) never goes into model-facing output (`content`,
// `structuredContent`), tool arguments or logs. Only the app-only tools return it, to the embedded view.
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { lstat, mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { getUiCapability, registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { loadBoardFile, parseBoardJson, validateBoard, type CodeLensBoard } from '@code-lens/report-schema';
import { buildBoardFromAnalysis } from '@code-lens/analysis';
import { dayOf, genericTitle, listSaved, localDay, localTime, openSaved, queryWords, score, validTimeZone, type SavedEntry } from './saved.js';

const here = dirname(fileURLToPath(import.meta.url));
const UI_URI = 'ui://code-lens/board.html';
const VIEW_TTL_MS = 15 * 60_000;
const BOARD_TTL_MS = 4 * VIEW_TTL_MS;
const DEMO_FILE = 'mcp-demo.fixture.codelens.json';
/** Installed package layout (`server/...`, see scripts/package.mjs) first, then the checkout layout. */
const firstExisting = (...paths: string[]) => paths.find(path => existsSync(path)) ?? paths[0];
/** Allowlist: board keys map to bundled synthetic fixtures only. Arbitrary paths are never read. */
const BOARDS: Record<string, string> = { demo: firstExisting(resolve(here, 'boards', DEMO_FILE), resolve(here, '../../../fixtures/boards', DEMO_FILE)) };
const UI_FILE = resolve(here, 'ui/board.html');
/** Offline viewer (same view, own CSP without any network access), built next to the map view. */
const VIEWER_FILE = resolve(here, 'ui/viewer.html');

/**
 * Code Lens data folder (same convention as the CLI). The agent writes its analysis into `drafts/`; the server reads
 * only plain file names there and saves the built board into `boards/`. Nothing else on disk is read.
 */
const DATA_DIR = process.env.CODE_LENS_DATA_DIR ?? (process.platform === 'win32' ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'CodeLens') : process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support', 'CodeLens') : join(process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'), 'code-lens'));
const DRAFTS_DIR = join(DATA_DIR, 'drafts');
const SAVED_DIR = join(DATA_DIR, 'boards');
const MAX_ANALYSIS_BYTES = 20_000_000;
const DRAFT_NAME = /^(?!\.)[\p{L}\p{N} _().-]{1,120}\.json$/u;

/** The packaged recipe: how the agent builds a board (plugin skill + the real analysis contract and Code Map guide). */
const RECIPE_FILES = [
  firstExisting(resolve(here, 'recipe/SKILL.md'), resolve(here, '../../../skill/code-lens/SKILL.md')),
  firstExisting(resolve(here, 'recipe/analysis-contract.md'), resolve(here, '../../../skill/code-lens/references/analysis-contract.md')),
  firstExisting(resolve(here, 'recipe/code-map.md'), resolve(here, '../../../skill/code-lens/references/code-map.md')),
];
function recipeText() {
  const parts = RECIPE_FILES.map(file => { try { return readFileSync(file, 'utf8').replace(/^---[\s\S]*?\n---\r?\n/, '').trim(); } catch { return ''; } });
  return [`Drafts folder: ${DRAFTS_DIR}`, '', ...parts.filter(Boolean).flatMap(part => [part, ''])].join('\n');
}

/** Opens a fixed local file with the system handler; no model input reaches the command line. */
function launchViewer() {
  if (process.env.CODE_LENS_NO_LAUNCH) return;
  void import('node:child_process').then(({ spawn }) => {
    const [cmd, args] = process.platform === 'win32' ? ['explorer.exe', [VIEWER_FILE]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [VIEWER_FILE]];
    spawn(cmd as string, args as string[], { stdio: 'ignore', detached: true, windowsHide: true }).on('error', () => undefined).unref();
  });
}

/** Opens a server-made loopback link (http://127.0.0.1:<port>/v/<random id>/) with the system handler. */
function launchUrl(url: string) {
  if (process.env.CODE_LENS_NO_LAUNCH || !/^http:\/\/127\.0\.0\.1:\d+\/v\/[A-Za-z0-9_-]+\/$/.test(url)) return;
  void import('node:child_process').then(({ spawn }) => {
    const [cmd, args] = process.platform === 'win32' ? ['explorer.exe', [url]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
    spawn(cmd as string, args as string[], { stdio: 'ignore', detached: true, windowsHide: true }).on('error', () => undefined).unref();
  });
}

const token = () => randomBytes(24).toString('base64url');
/**
 * View key: a per-process secret written only into the UI resource HTML (resources/read, which hosts fetch for the
 * view, not for the model). With a board key it lets the view fetch its board when the host does not forward the
 * tool result's `_meta` (observed: Claude Desktop chat showed the view without a view id). It never appears in
 * model-facing output. Model access to the app-only tool itself is prevented by the host (`visibility`).
 */
const VIEW_KEY = token();
const keyMatches = (value: unknown) => typeof value === 'string' && value.length === VIEW_KEY.length && timingSafeEqual(Buffer.from(value), Buffer.from(VIEW_KEY));
const withViewKey = (html: string) => html.replace(/<head[^>]*>/i, head => `${head}<meta name="code-lens-view-key" content="${VIEW_KEY}">`);
const views = new Map<string, { board: string; expires: number }>();
const links = new Map<string, { board: string; expires: number }>();
/** Boards built from the agent's analysis in this process, keyed by an opaque random id. */
const built = new Map<string, { board: CodeLensBoard; expires: number }>();
const live = <T extends { expires: number }>(map: Map<string, T>, id: unknown) => { if (typeof id !== 'string') return undefined; const item = map.get(id); if (!item || item.expires < Date.now()) { map.delete(id); return undefined; } return item; };
const knownBoard = (key: unknown): key is string => typeof key === 'string' && (Object.hasOwn(BOARDS, key) || !!live(built, key));

async function loadBoard(key: string): Promise<CodeLensBoard> {
  const own = live(built, key);
  if (own) return own.board;
  return validateBoard(JSON.parse(await readFile(BOARDS[key], 'utf8')));
}
async function uiHtml(): Promise<string> {
  return readFile(UI_FILE, 'utf8').catch(() => '<!doctype html><html><body data-code-lens-mcp-app="missing-build"><p>Code Lens view is not built. Run npm run build.</p></body></html>');
}
const fail = (text: string) => ({ isError: true, content: [{ type: 'text' as const, text }] });

/**
 * Model-facing summary: title and counts only. No method names, paths, source lines or notes.
 * The server only knows what it returned, never whether the host actually displayed the view.
 */
function summary(board: CodeLensBoard, clientDeclaredApps: boolean, synthetic: boolean) {
  const map = board.analysis.views.codeMap as { frames?: unknown[]; cards?: Array<{ methodChange?: string }>; edges?: unknown[] } | undefined;
  const cards = map?.cards ?? [];
  const changes: Record<string, number> = {};
  for (const card of cards) changes[card.methodChange ?? 'unknown'] = (changes[card.methodChange ?? 'unknown'] ?? 0) + 1;
  const counts = { frames: map?.frames?.length ?? 0, cards: cards.length, edges: map?.edges?.length ?? 0, changes };
  const text = [`Code Lens prepared the board "${board.title}"${synthetic ? ' (synthetic demo)' : ''} for the Code Lens map view.`,
    `${counts.frames} frame(s), ${counts.cards} card(s), ${counts.edges} call arrow(s); changes: ${Object.entries(changes).map(([kind, n]) => `${kind} ${n}`).join(', ') || 'none'}.`,
    'Source code and notes of the board go only to the map view and are not included in this result.',
    clientDeclaredApps
      ? 'The board was sent to the Code Lens map panel. The client does not confirm that the panel is displayed, so do not say it is open; tell the user the board was sent to the panel and that they can say so if they do not see it. Do not ask a yes/no question about it.'
      : 'This client did not declare MCP Apps support, so no interactive map is expected here. Do not tell the user the map is open.'].join('\n');
  return { text, counts };
}
type BoardRef = { viewId?: string; board?: string; viewKey?: string };
/** Resolves which board the view may fetch: a live view id from result `_meta`, or a known board key + view key. */
function boardFor(ref: BoardRef): string | undefined {
  const view = live(views, ref.viewId);
  if (view) return view.board;
  if (knownBoard(ref.board) && keyMatches(ref.viewKey)) return ref.board;
  return undefined;
}
const refSchema = { viewId: z.string().max(128).optional(), board: z.string().max(64).optional(), viewKey: z.string().max(128).optional() };

let http: { server: Server; port: number } | undefined;
async function loopback(): Promise<number> {
  if (http) return http.port;
  const server = createServer(async (req, res) => {
    const port = (server.address() as { port: number }).port;
    if (req.method !== 'GET' || req.headers.host !== `127.0.0.1:${port}`) { res.writeHead(403).end(); return; }
    const match = /^\/v\/([A-Za-z0-9_-]+)\/(board\.json)?$/.exec(req.url ?? '');
    const link = match ? live(links, match[1]) : undefined;
    if (!match || !link || !knownBoard(link.board)) { res.writeHead(404).end(); return; }
    const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
    if (match[2]) res.writeHead(200, { ...headers, 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(await loadBoard(link.board)));
    else res.writeHead(200, { ...headers, 'Content-Type': 'text/html; charset=utf-8' }).end(await uiHtml());
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  server.unref();
  http = { server, port: (server.address() as { port: number }).port };
  return http.port;
}
async function browserUrl(board: string) { const id = token(); links.set(id, { board, expires: Date.now() + VIEW_TTL_MS }); return `http://127.0.0.1:${await loopback()}/v/${id}/`; }

/** Error text for the agent about its analysis: structure only, never captured source lines. */
function analysisProblem(error: unknown, input: unknown): string {
  const issues = (error as { issues?: Array<{ path?: unknown[]; code?: string; message?: string }> }).issues;
  let message = Array.isArray(issues)
    ? issues.slice(0, 12).map(issue => `${(issue.path ?? []).join('.') || '(root)'}: ${issue.code ?? 'invalid'}`).join('; ')
    : error instanceof Error ? error.message : String(error);
  const methods = (input as { methods?: Array<{ before?: { sourceText?: unknown } | null; after?: { sourceText?: unknown } | null }> })?.methods;
  const lines = Array.isArray(methods) ? methods.flatMap(item => [item?.before?.sourceText, item?.after?.sourceText]).filter((text): text is string => typeof text === 'string').flatMap(text => text.split(/\r?\n/)).map(line => line.trim()).filter(line => line.length >= 6) : [];
  for (const line of lines) message = message.split(line).join('…');
  return message.slice(0, 900);
}

/** Reads `<drafts>/<file>` (plain name, no links), builds and validates the board, saves it, registers it for the view. */
async function boardFromDraft(file: string): Promise<{ key: string; board: CodeLensBoard; savedAs: string } | { error: string }> {
  if (!DRAFT_NAME.test(file)) return { error: `"file" must be a plain file name ending in .json inside the Code Lens drafts folder (${DRAFTS_DIR}), without folders.` };
  await mkdir(DRAFTS_DIR, { recursive: true });
  const folder = await realpath(DRAFTS_DIR);
  const path = join(folder, file);
  const info = await lstat(path).catch(() => null);
  if (!info) return { error: `No file named "${file}" in the Code Lens drafts folder (${DRAFTS_DIR}). Write the analysis there first.` };
  if (info.isSymbolicLink() || !info.isFile() || dirname(await realpath(path)) !== folder) return { error: 'The draft must be a regular file directly inside the drafts folder (no links).' };
  if (info.size > MAX_ANALYSIS_BYTES) return { error: 'The draft is larger than 20 MB; split the change into a smaller board.' };
  let input: unknown;
  try { input = parseBoardJson(await readFile(path, 'utf8')); } catch { return { error: 'The draft is not valid JSON.' }; }
  let board: CodeLensBoard;
  try {
    board = input && typeof input === 'object' && 'format' in input ? (await loadBoardFile(input)).board : await buildBoardFromAnalysis(input);
  } catch (error) { return { error: `The analysis is not valid: ${analysisProblem(error, input)}` }; }
  const frames = (board.analysis.views.codeMap as { frames?: unknown[] } | undefined)?.frames ?? [];
  if (!frames.length) return { error: 'The analysis has no codeMap frames; add at least one frame with cards.' };
  if (genericTitle(board.title)) return { error: `The board needs a meaningful title: name the behaviour or change it shows (for example "Checkout applies a discount above 100"), not "${board.title.slice(0, 60)}", a date or an id. Keep a name the user gave explicitly. Set "title" in the analysis file and call show_board again.` };
  await mkdir(SAVED_DIR, { recursive: true });
  // A saved board is never overwritten: older boards keep their file, id and name; a rebuild is a new saved board.
  const stem = /^[\w-]{1,80}$/.test(board.boardId) ? board.boardId : randomUUID();
  const savedAs = `${existsSync(join(SAVED_DIR, `${stem}.codelens.json`)) ? `${stem}-${randomBytes(3).toString('hex')}` : stem}.codelens.json`;
  const temp = join(SAVED_DIR, `.${savedAs}.${randomUUID()}.tmp`);
  await writeFile(temp, JSON.stringify(board, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  await rename(temp, join(SAVED_DIR, savedAs));
  const key = token();
  built.set(key, { board, expires: Date.now() + BOARD_TTL_MS });
  return { key, board, savedAs };
}

/** Server instructions: how an agent makes and shows a board without a separately installed skill. */
export function instructions() {
  return [
    'Code Lens shows code changes as a Code Map board: whole method bodies as cards, arrows from exact call lines, one frame per flow, Before/After.',
    'When the user asks for a Code Lens board (map, diagram) of their changes, e.g. "make a board of my changes": call get_board_recipe, follow it (analyse the Git diff and the changed methods yourself, read-only), write the compact analysis JSON into the Code Lens drafts folder, then call show_board with that file name. show_board builds and validates the board and opens it in the Code Lens map view.',
    'Name every board after the behaviour or change it shows (e.g. "Checkout applies a discount above 100"), never "My changes", a date or an id; keep a name the user gave explicitly. Build an extended board (extra context frame on the left, unchanged callers/helpers/types, line notes) only when the user explicitly asks for an extended board; the recipe describes it.',
    'Open vs build: when the user asks to open, show or go back to an existing board ("show yesterday\'s board", "open the discount board and go to discount()", "покажи вчерашнюю доску", "открой доску про скидку и перейди к discount"), call open_saved_board with words of the board name, day/timezone or latest, and focus, plus project = the repository name of the current working folder (its git top-level folder name, or the folder name). Do not guess project from memory or earlier chats; omit it when there is no working folder. When the result names the project, tell the user whose board was opened; do not rebuild and do not run git for that. Build (get_board_recipe + show_board) only when they ask to make/build a board. If open_saved_board lists choices or projects, ask the user which one; never pick silently.',
    `Drafts folder: ${DRAFTS_DIR}`,
    'Never put source code, diffs or board JSON into Code Lens tool arguments or the chat: the board content goes only to the map view. Tool results contain the title and counts only. After showing a board, say it was sent to the Code Lens panel and that the user can tell you if they do not see it; the client does not confirm the display, so never claim it is visible and do not ask a yes/no question about it.',
    'show_code_map with board "demo" shows a synthetic demo board; open_local_viewer opens an offline viewer for .codelens.json files the user picks.',
  ].join('\n');
}

export function createCodeLensServer() {
  const server = new McpServer({ name: 'code-lens', version: '0.7.2' }, { instructions: instructions() });
  const appsDeclared = () => getUiCapability(server.server.getClientCapabilities())?.mimeTypes?.includes(RESOURCE_MIME_TYPE) ?? false;
  /** Same result shape for the demo and agent boards: summary, counts and an opaque board key; view id only in _meta. */
  const shown = (key: string, board: CodeLensBoard, synthetic: boolean, extra: { request?: Record<string, string>; note?: string; project?: string } = {}) => {
    const viewId = token();
    views.set(viewId, { board: key, expires: Date.now() + VIEW_TTL_MS });
    const { text, counts } = summary(board, appsDeclared(), synthetic);
    return { content: [{ type: 'text' as const, text: text + (extra.note ?? '') }], structuredContent: { title: board.title, synthetic, board: key, ...counts, ...(extra.project ? { project: extra.project } : {}), ...(extra.request ? { request: extra.request } : {}) }, _meta: { 'code-lens/view': { viewId } } };
  };
  registerAppResource(server, 'Code Lens board view', UI_URI, { mimeType: RESOURCE_MIME_TYPE, description: 'Read-only Code Map (Before/After)' },
    async () => ({ contents: [{ uri: UI_URI, mimeType: RESOURCE_MIME_TYPE, text: withViewKey(await uiHtml()), _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] }, prefersBorder: true } } }] }));

  server.registerTool('get_board_recipe', {
    title: 'Code Lens: how to make a board of changes',
    description: 'Returns the Code Lens recipe for building a board of the user\'s code changes: the drafts folder to write the analysis into, the steps, the analysis JSON contract and the Code Map guide. Call it first when the user asks for a Code Lens board of their changes. Takes no arguments.',
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async () => ({ content: [{ type: 'text' as const, text: recipeText() }] }));

  registerAppTool(server, 'show_board', {
    title: 'Show a Code Lens board of changes',
    description: `Build the Code Lens board from the analysis JSON you wrote by the get_board_recipe recipe and open it in the Code Lens map view. Pass only the file name inside the drafts folder (${DRAFTS_DIR}). The board is validated (hashes, call lines, sections) and saved locally; the result contains the title and counts only, or the validation problem to fix.`,
    inputSchema: { file: z.string().max(160).describe('Plain file name of the analysis JSON inside the Code Lens drafts folder, e.g. "my-changes.json".') },
    annotations: { readOnlyHint: false, openWorldHint: false },
    _meta: { ui: { resourceUri: UI_URI } },
  }, async ({ file }) => {
    const made = await boardFromDraft(file);
    if ('error' in made) return fail(made.error);
    return shown(made.key, made.board, false, { note: `\nThe board file was saved locally as ${made.savedAs} in the Code Lens boards folder.` });
  });

  registerAppTool(server, 'show_code_map', {
    title: 'Show Code Lens demo map',
    description: 'Show the synthetic Code Lens demo board (Before/After code map) in an embedded view. Only board "demo" is available here; to show the user\'s changes use get_board_recipe and show_board. Optional: focus on a method or frame by name, start on Before or After. The result contains a summary only, never source code.',
    inputSchema: {
      board: z.string().max(64).describe('Board key. Only "demo" is available.'),
      focus: z.string().max(120).optional().describe('Method, class or frame name to center the map on (matched in the view).'),
      changes: z.enum(['after', 'before']).optional().describe('"after" (default) shows the new code with changes marked, "before" the old code.'),
    },
    _meta: { ui: { resourceUri: UI_URI } },
  }, async ({ board, focus, changes }) => {
    if (!Object.hasOwn(BOARDS, board)) return fail('Unknown board. show_code_map only shows the synthetic board "demo"; for the user\'s changes use get_board_recipe and show_board.');
    const loaded = await loadBoard(board).catch(() => null);
    if (!loaded) return fail('The demo board could not be loaded or failed validation.');
    const request = { ...(focus?.trim() ? { focus: focus.trim() } : {}), ...(changes ? { changes } : {}) };
    const asked = Object.keys(request).length > 0;
    // structuredContent holds counts, the board key and the view request the model itself passed in (lets the view
    // work when a host drops `_meta` or tool input); never board content and never a capability.
    return shown(board, loaded, true, { ...(asked ? { request, note: '\nThe requested focus/Before-After state was passed to the map view, which applies it locally; the server does not report whether it matched.' } : {}) });
  });

  // Reopen a board saved earlier by show_board (also by 0.6.0) without drafts, Git or a rebuild. Chooses by stable id,
  // project, local day and name words; never guesses between projects or among several matches. The model gets only
  // what an explicit search needs: title, project, local time and id of at most five candidates; never paths or content.
  registerAppTool(server, 'open_saved_board', {
    title: 'Open a saved Code Lens board',
    description: 'Open a Code Lens board that was built and saved earlier, in the Code Lens map view, without rebuilding it. Use it when the user asks to open/show an existing board ("show yesterday\'s board", "open the board about the discount and go to discount()"); use get_board_recipe + show_board only when they ask to build or make a new board. Pass project = the repository name of the current working folder (git top-level folder name, or the folder name); do not guess it from memory or earlier chats, and omit it when there is no working folder. Without a project, boards of several projects are never mixed: the result asks which project; if only one project matches, the board opens and the result names its project, which you tell the user. If several boards or projects match, nothing is opened and the result lists short choices: ask the user, then call again with the chosen id. The result contains the title and counts only.',
    inputSchema: {
      query: z.string().max(200).optional().describe('Words from the board name, in the user\'s language (e.g. "discount checkout"). Omit to choose by day or latest.'),
      project: z.string().max(120).optional().describe('Repository name of the current working folder (git top-level folder name, or the folder name). Do not guess; omit it when there is no working folder.'),
      day: z.string().max(20).optional().describe('"today", "yesterday" or a date YYYY-MM-DD in the user\'s time zone.'),
      timezone: z.string().max(64).optional().describe('IANA time zone of the user for "today"/"yesterday" (e.g. "Europe/Bratislava"). Default: this computer\'s time zone.'),
      latest: z.boolean().optional().describe('true: open the newest matching board ("my last board").'),
      id: z.string().max(100).optional().describe('Stable id of a saved board from an earlier choice list.'),
      focus: z.string().max(120).optional().describe('Method, class or frame name to center the map on (matched in the view).'),
      changes: z.enum(['after', 'before']).optional().describe('"after" (default) shows the new code with changes marked, "before" the old code.'),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: UI_URI } },
  }, async ({ query, project, day, timezone, latest, id, focus, changes }) => {
    const zone = timezone?.trim() || Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!validTimeZone(zone)) return fail(`Unknown time zone "${zone.slice(0, 64)}". Use an IANA name such as "Europe/Bratislava".`);
    const request = { ...(focus?.trim() ? { focus: focus.trim() } : {}), ...(changes ? { changes } : {}) };
    const open = async (entry: SavedEntry | string, extra = '') => {
      const board = await openSaved(SAVED_DIR, typeof entry === 'string' ? entry : entry.id);
      if (!board) return fail('That saved board could not be opened: it is missing or failed validation. Build a new board with get_board_recipe and show_board.');
      const key = token();
      built.set(key, { board, expires: Date.now() + BOARD_TTL_MS });
      const asked = Object.keys(request).length > 0;
      const saved = typeof entry === 'string' ? '' : ` (saved ${localTime(entry.createdAt, zone)})`;
      // The project is always named, so the agent can tell the user whose board this is (also when none was given).
      const owner = (board.analysis.repository?.name ?? '').trim().slice(0, 120) || '(no project)';
      const whose = project?.trim() ? '' : ' No project was given: tell the user which project this board belongs to.';
      return shown(key, board, false, { project: owner, ...(asked ? { request } : {}), note: `\nProject: ${owner}.${whose}\nOpened the saved board${saved}; it was not rebuilt and may not reflect later code changes.${extra}${asked ? '\nThe requested focus/Before-After state was passed to the map view, which applies it locally; the server does not report whether it matched.' : ''}` });
    };
    if (id?.trim()) return open(id.trim());
    let pool = await listSaved(SAVED_DIR);
    if (project?.trim()) pool = pool.filter(entry => entry.project.toLowerCase() === project.trim().toLowerCase());
    if (day?.trim()) {
      const wanted = dayOf(day, zone);
      if (!wanted) return fail('"day" must be "today", "yesterday" or a date YYYY-MM-DD.');
      pool = pool.filter(entry => localDay(entry.createdAt, zone) === wanted);
    }
    const words = query ? queryWords(query) : [];
    if (words.length) {
      const scored = pool.map(entry => ({ entry, hits: score(entry.title, words) })).filter(item => item.hits > 0);
      const best = Math.max(0, ...scored.map(item => item.hits));
      pool = scored.filter(item => item.hits === best).map(item => item.entry);
    }
    const asked = [project?.trim() && `project "${project.trim().slice(0, 60)}"`, day?.trim() && `day ${day.trim()}`, words.length && `name words "${words.join(' ').slice(0, 80)}"`].filter(Boolean).join(', ') || 'any board';
    if (!pool.length) return fail(`No saved Code Lens board matches (${asked}). Tell the user; offer to build a new board of the current changes, or to search with other words or another day.`);
    const projects = [...new Set(pool.map(entry => entry.project || '(no project)'))];
    if (!project?.trim() && projects.length > 1) {
      return { isError: true, content: [{ type: 'text' as const, text: `Saved boards of several projects match (${asked}); nothing was opened. Which project? Ask the user, or pass the repository name of the current working folder as "project".` }], structuredContent: { projects: projects.slice(0, 8) } };
    }
    const sameName = pool.every(entry => entry.title === pool[0].title);
    if (pool.length === 1 || latest || sameName) return open(pool[0], pool.length > 1 && sameName && !latest ? `\n${pool.length - 1} older saved version(s) have the same name.` : '');
    const choices = pool.slice(0, 5).map(entry => ({ id: entry.id, title: entry.title, project: entry.project, created: localTime(entry.createdAt, zone) }));
    return { isError: true, content: [{ type: 'text' as const, text: `${pool.length} saved boards match (${asked}); nothing was opened. Which one? Show the user these choices (title, saved time), then call open_saved_board with the chosen "id":\n${choices.map(choice => `- ${choice.title} — ${choice.created} — id ${choice.id}`).join('\n')}` }], structuredContent: { choices } };
  });

  // Own board files stay out of the chat host: this opens a separate offline page where the user picks the file. The
  // page has no network access (CSP connect-src 'none'); nothing about the file comes back here or to the model.
  server.registerTool('open_local_viewer', {
    title: 'Open Code Lens offline viewer',
    description: 'Open the Code Lens offline viewer in the default browser so the user can choose their own .codelens.json board file there. The board is read only in that browser window and never sent to the chat. Takes no arguments.',
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async () => {
    if (!existsSync(VIEWER_FILE)) return fail('The Code Lens offline viewer is not included in this installation.');
    launchViewer();
    return { content: [{ type: 'text' as const, text: 'Asked the system to open the Code Lens offline viewer in the default browser. The user chooses their .codelens.json file there; it is read only in that browser window and is not sent to this chat or to the Code Lens server. This tool cannot confirm that the browser opened; ask the user.' }] };
  });

  server.registerPrompt('board_of_my_changes', {
    title: 'Code Lens: board of my changes',
    description: 'Make a Code Lens board of the current uncommitted Git changes of this project and show it in the map view.',
  }, () => ({ messages: [{ role: 'user' as const, content: { type: 'text' as const, text: BOARD_PROMPT } }] }));

  registerAppTool(server, 'code_lens_board_view', {
    title: 'Code Lens board data (view only)',
    description: 'Used by the Code Lens view to fetch the board it displays.',
    inputSchema: refSchema,
    _meta: { ui: { resourceUri: UI_URI, visibility: ['app'] } },
  }, async (ref) => {
    const board = boardFor(ref);
    if (!board) return fail('This view has expired or is not authorised. Ask to show the map again.');
    return { content: [{ type: 'text' as const, text: 'Board data delivered to the Code Lens view.' }], structuredContent: { board: await loadBoard(board) } };
  });

  registerAppTool(server, 'code_lens_browser_link', {
    title: 'Code Lens local browser link (view only)',
    description: 'Used by the Code Lens view to open the same board in a local browser (127.0.0.1 only).',
    inputSchema: refSchema,
    _meta: { ui: { resourceUri: UI_URI, visibility: ['app'] } },
  }, async (ref) => {
    const board = boardFor(ref);
    if (!board) return fail('This view has expired or is not authorised. Ask to show the map again.');
    return { content: [{ type: 'text' as const, text: 'Local browser link created.' }], structuredContent: { url: await browserUrl(board) } };
  });

  // Fallback for hosts that do not open links for the view (or refused and the user clicked again): Code Lens itself
  // asks the system to open the local link of the board this view shows. Only a live view id or a known board key +
  // view key are accepted; the command line is a fixed launcher plus a server-made http://127.0.0.1 link, never input.
  registerAppTool(server, 'code_lens_open_in_browser', {
    title: 'Open the Code Lens board in the local browser (view only)',
    description: 'Used by the Code Lens view to open the board it shows in the default browser via a 127.0.0.1 link.',
    inputSchema: refSchema,
    _meta: { ui: { resourceUri: UI_URI, visibility: ['app'] } },
  }, async (ref) => {
    const board = boardFor(ref);
    if (!board) return fail('This view has expired or is not authorised. Ask to show the map again.');
    const url = await browserUrl(board);
    launchUrl(url);
    return { content: [{ type: 'text' as const, text: 'Asked the system to open the board in the default browser.' }], structuredContent: { url } };
  });
  return server;
}
export const BOARD_PROMPT = 'Make a Code Lens board of my current Git changes: call the Code Lens tool get_board_recipe, follow it (working changes against HEAD), write the analysis into the Code Lens drafts folder and open it with show_board. Do not paste code into the chat.';

async function main() {
  const command = process.argv[2];
  if (command === 'viewer') { launchViewer(); console.log(existsSync(VIEWER_FILE) ? 'Opening the Code Lens offline viewer in the default browser.' : 'The offline viewer is not built.'); return; }
  if (command === 'open') {
    // Manual local fallback: serves the synthetic board on 127.0.0.1 and prints the link (no model involved).
    const url = await browserUrl('demo');
    http?.server.ref();
    console.log(`Code Lens demo board: ${url}\nPress Ctrl+C to stop.`);
    if (!process.argv.includes('--no-open')) { const { spawn } = await import('node:child_process'); const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]]; spawn(cmd as string, args as string[], { stdio: 'ignore', detached: true, windowsHide: true }).unref(); }
    return;
  }
  await createCodeLensServer().connect(new StdioServerTransport());
}
// No top-level await: the installable packages bundle this file as CommonJS (scripts/package.mjs),
// which Claude Desktop's built-in Node runs most reliably.
main().catch(error => { console.error(error); process.exit(1); });
