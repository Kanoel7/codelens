#!/usr/bin/env node
// Acceptance smoke for the INSTALLABLE packages built by `scripts/package.mjs`.
// Usage (from this repository): node scripts/smoke-packages.mjs [<package dir>]   (default: .tmp/packages)
//
// It never uses the checkout's own server or fixture: both packages are unpacked into a temporary folder whose
// path contains spaces and Cyrillic letters, and every server is started from an unrelated working directory.
// Checks: SHA256SUMS, archive trees (allowlist, no machine paths), MCPB manifest (official `mcpb validate`),
// Codex marketplace/plugin/mcp.json, real stdio MCP per package (tools/list, show_code_map(board:"demo"),
// resources/read with the inlined HTML, app-only board fetch, no source/notes/canaries in model-facing output),
// optional install/remove with the installed Codex CLI in a throwaway CODEX_HOME, optional Before/After render
// of the packaged view in local Chrome. Optional parts print SKIP with the reason; any failure exits 1.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkgDir = resolve(process.argv[2] ?? join(repo, '.tmp', 'packages'));
const FILES = { claude: 'CodeLens.mcpb', codex: 'CodeLens-Codex.zip', viewer: 'CodeLens-Viewer.html', sums: 'SHA256SUMS.txt' };
const UI_URI = 'ui://code-lens/board.html';
const CANARIES = ['CODELENS_CANARY_BEFORE_K4P9Z', 'CODELENS_CANARY_AFTER_M7Q2X', 'CODELENS_CANARY_NOTE_W3R8V'];
const BOARD_REL = 'server/boards/mcp-demo.fixture.codelens.json';
// Anything that ties a package to this machine or this checkout must not be inside it.
const MACHINE_MARKERS = [repo, repo.replaceAll('\\', '/'), homedir(), homedir().replaceAll('\\', '/'), process.env.USERNAME, process.env.USER].filter(marker => marker && marker.length >= 4);

let failures = 0;
const ok = (msg) => console.log(`PASS  ${msg}`);
const skip = (msg) => console.log(`SKIP  ${msg}`);
const fail = (msg) => { failures++; console.log(`FAIL  ${msg}`); };
const check = (cond, msg) => (cond ? ok(msg) : fail(msg));
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

// ---- 0. artifacts and checksums -------------------------------------------------------------------------
for (const name of Object.values(FILES)) if (!existsSync(join(pkgDir, name))) fail(`missing ${join(pkgDir, name)} (build with: npm run build && npm run package)`);
if (failures) { console.log(`\nRESULT: FAILED (${failures})`); process.exit(1); }
{
  const lines = readFileSync(join(pkgDir, FILES.sums), 'utf8').split(/\r?\n/).filter(Boolean);
  const listed = new Map(lines.map(line => { const m = /^([0-9a-f]{64}) [ *](.+)$/.exec(line); return m ? [m[2], m[1]] : ['?', '?']; }));
  for (const name of [FILES.claude, FILES.codex, FILES.viewer]) check(listed.get(name) === sha256(readFileSync(join(pkgDir, name))), `SHA256 matches for ${name}`);
}

// ---- unpack into a path with spaces + Cyrillic ------------------------------------------------------------
const work = join(tmpdir(), `Code Lens проверка ${randomBytes(3).toString('hex')}`);
const elsewhere = join(work, 'другая папка'); // unrelated cwd for server processes
mkdirSync(elsewhere, { recursive: true });
function unpack(zipFile, into) {
  const entries = unzipSync(new Uint8Array(readFileSync(zipFile)));
  const names = [];
  for (const [name, data] of Object.entries(entries)) {
    if (name.endsWith('/')) continue;
    const target = resolve(into, name);
    if (!target.startsWith(resolve(into) + sep)) throw new Error(`zip entry escapes root: ${name}`);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, data);
    names.push(name);
  }
  return names.sort();
}
function treeCheck(label, names, root, allowed) {
  const bad = names.filter(name => !allowed.some(rx => rx.test(name)));
  check(bad.length === 0, `${label}: only packaged files (${names.length}) ${bad.length ? `unexpected: ${bad.join(', ')}` : ''}`);
  const tied = [];
  for (const name of names) {
    const text = readFileSync(join(root, name), 'latin1');
    for (const marker of MACHINE_MARKERS) if (marker && text.includes(marker)) tied.push(`${name} contains ${JSON.stringify(marker)}`);
  }
  check(tied.length === 0, `${label}: no machine/checkout paths inside ${tied.length ? tied.join('; ') : ''}`);
}

// ---- real stdio MCP checks against one unpacked server ---------------------------------------------------
async function mcpCheck(label, { command, args, cwd, boardFile }) {
  const board = JSON.parse(readFileSync(boardFile, 'utf8'));
  const lines = board.analysis.shared.sourceBlobs.flatMap(blob => blob.sourceText.split(/\r?\n/)).map(line => line.trim()).filter(line => line.length >= 12);
  const secrets = [...new Set([...CANARIES, ...lines, ...board.canvas.notes.map(note => note.text)])];
  const leaked = (text) => secrets.filter(secret => text.includes(secret));
  const modelFacing = (result) => JSON.stringify({ content: result.content ?? [], structuredContent: result.structuredContent ?? null });
  const client = new Client({ name: 'code-lens-package-smoke', version: '0.0.0' });
  let stderr = '';
  const transport = new StdioClientTransport({ command, args, cwd, stderr: 'pipe', env: { ...process.env, CODE_LENS_NO_LAUNCH: '1', CODE_LENS_DATA_DIR: join(work, 'data') } });
  transport.stderr?.on('data', chunk => { stderr += chunk; });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    const show = tools.find(tool => tool.name === 'show_code_map');
    check(show?._meta?.ui?.resourceUri === UI_URI, `${label}: tools/list has show_code_map with UI resource`);
    check(['code_lens_board_view', 'code_lens_browser_link'].every(name => JSON.stringify(tools.find(t => t.name === name)?._meta?.ui?.visibility) === '["app"]'), `${label}: data tools are app-only`);
    const shown = await client.callTool({ name: 'show_code_map', arguments: { board: 'demo' } });
    const facing = modelFacing(shown);
    check(!shown.isError && facing.includes('Code Lens MCP demo (synthetic)'), `${label}: show_code_map(board:"demo") returns the summary`);
    check(leaked(facing).length === 0, `${label}: no source lines, notes or canaries in model-facing result (${secrets.length} secrets checked)`);
    const viewId = shown._meta?.['code-lens/view']?.viewId;
    check(typeof viewId === 'string' && !facing.includes(viewId), `${label}: view id only in _meta`);
    const resource = await client.readResource({ uri: UI_URI });
    const html = resource.contents[0]?.text ?? '';
    check(resource.contents[0]?.mimeType === 'text/html;profile=mcp-app' && html.includes('data-code-lens-mcp-app="map"') && !html.includes('missing-build') && html.length > 100_000, `${label}: resources/read returns the inlined view HTML (${html.length} chars)`);
    check(!/<script[^>]+src=|<link[^>]+href=["']https?:/i.test(html) && leaked(html).length === 0, `${label}: view HTML has no external scripts and no board content`);
    const view = await client.callTool({ name: 'code_lens_board_view', arguments: { viewId } });
    check(!view.isError && JSON.stringify(view.structuredContent).includes(CANARIES[1]), `${label}: app-only tool delivers the packaged synthetic board`);
    const viewKey = /<meta name="code-lens-view-key" content="([A-Za-z0-9_-]{20,})">/.exec(html)?.[1];
    check(Boolean(viewKey) && !facing.includes(viewKey) && shown.structuredContent?.board === 'demo', `${label}: view key only in the view HTML, board key in the result`);
    const viaKey = await client.callTool({ name: 'code_lens_board_view', arguments: { board: 'demo', viewKey } });
    const noKey = await client.callTool({ name: 'code_lens_board_view', arguments: { board: 'demo' } });
    check(!viaKey.isError && JSON.stringify(viaKey.structuredContent).includes(CANARIES[1]) && noKey.isError === true, `${label}: board reachable without result _meta only with the view key`);
    check(!/is shown in the Code Lens view/i.test(facing) && /did not declare MCP Apps support/.test(facing), `${label}: summary does not claim the map is visible`);
    const focused = await client.callTool({ name: 'show_code_map', arguments: { board: 'demo', focus: 'UpdateButtonState', changes: 'before' } });
    check(!focused.isError && JSON.stringify(focused.structuredContent?.request) === '{"focus":"UpdateButtonState","changes":"before"}' && leaked(modelFacing(focused)).length === 0, `${label}: focus/changes request passed to the view, no content leaked`);
    const opened = await client.callTool({ name: 'open_local_viewer', arguments: {} });
    const openedText = modelFacing(opened);
    check(!opened.isError && /not sent to this chat/.test(openedText) && !/[A-Za-z]:\\\\|viewer\.html|file:/i.test(openedText), `${label}: open_local_viewer answers without paths or content (launch disabled in smoke)`);
    const bad = await client.callTool({ name: 'show_code_map', arguments: { board: '../../secret.codelens.json' } }).catch(error => ({ isError: true, content: [{ type: 'text', text: error.message }] }));
    check(bad.isError === true && !modelFacing(bad).includes('secret.codelens'), `${label}: unknown board refused`);
  } catch (error) {
    fail(`${label}: MCP session failed: ${error.message}${stderr ? `\n      stderr: ${stderr.slice(0, 600)}` : ''}`);
  } finally { await client.close().catch(() => {}); }
}

/** The project licence shipped in a package is the root LICENSE byte for byte; third-party notices are present. */
const ROOT_LICENSE = readFileSync(join(repo, 'LICENSE'));
function licenceCheck(label, root) {
  const shipped = existsSync(join(root, 'LICENSE.txt')) ? readFileSync(join(root, 'LICENSE.txt')) : Buffer.alloc(0);
  check(shipped.equals(ROOT_LICENSE) && /^MIT License/.test(shipped.toString('utf8')), `${label}: LICENSE.txt equals the root LICENSE (MIT)`);
  const notices = existsSync(join(root, 'THIRD_PARTY_NOTICES.txt')) ? readFileSync(join(root, 'THIRD_PARTY_NOTICES.txt'), 'utf8') : '';
  const listed = [...notices.matchAll(/^(@?[\w./-]+)@\d+\.\d+\.\d+\S*  \(/gm)].map(m => m[1]);
  check(['react', '@modelcontextprotocol/server', '@modelcontextprotocol/ext-apps', 'zod'].every(name => listed.includes(name)) && /Permission is hereby granted/.test(notices), `${label}: THIRD_PARTY_NOTICES.txt lists the bundled packages with their licence texts (${listed.length})`);
}

// ---- "Make a board of my changes" end to end on a synthetic Git repository, against one unpacked server -----
// tests/mcp-board.test.ts over real stdio: the recipe (drafts folder + real contract), a scripted agent analyses the
// real working changes and writes the analysis, show_board builds/validates/saves the ordinary board, the view gets it
// through the app-only tool, the model gets title and counts only, drafts are plain names only, repository unchanged.
function boardCheck(label, serverFile) {
  const fixtures = join(work, 'git репозитории');
  mkdirSync(fixtures, { recursive: true });
  const run = spawnSync(process.execPath, [join(repo, 'scripts', 'run-tests.mjs'), 'tests/mcp-board.test.ts', 'tests/mcp-saved.test.ts', 'tests/mcp-extended.test.ts'], { cwd: repo, env: { ...process.env, CODE_LENS_MCP_SERVER: serverFile, CODE_LENS_TEST_TMP: fixtures, CODE_LENS_DATA_DIR: join(work, 'data') }, encoding: 'utf8', windowsHide: true, timeout: 300_000 });
  const out = `${run.stdout ?? ''}${run.stderr ?? ''}`;
  const passed = /Tests\s+(\d+) passed/.exec(out)?.[1];
  check(run.status === 0 && Number(passed) >= 17, `${label}: agent board from real synthetic Git changes (recipe, show_board builds + validates + saves; saved boards reopen after a restart without drafts: yesterday/name/latest, choices instead of guesses, other project refused; normal vs extended board with proved inherits/owns side frame, view gets the full board, model gets title/counts only, drafts folder only, repo unchanged): ${passed ?? 0} passed${run.status ? `\n${out.split('\n').filter(line => /×|Error|expected/.test(line)).slice(0, 8).join('\n')}` : ''}`);
}

// ---- 1. Claude Desktop extension (.mcpb) -----------------------------------------------------------------
const claudeRoot = join(work, 'Claude расширение');
const claudeNames = unpack(join(pkgDir, FILES.claude), claudeRoot);
treeCheck('MCPB', claudeNames, claudeRoot, [/^manifest\.json$/, /^server\/index\.cjs$/, /^server\/ui\/(board|viewer)\.html$/, /^server\/boards\/mcp-demo\.fixture\.codelens\.json$/, /^server\/recipe\/(SKILL|analysis-contract|code-map)\.md$/, /^(LICENSE|THIRD_PARTY_NOTICES)\.txt$/, /^icon\.png$/]);
const manifest = JSON.parse(readFileSync(join(claudeRoot, 'manifest.json'), 'utf8'));
licenceCheck('MCPB', claudeRoot);
check(manifest.license === 'MIT', 'MCPB: manifest declares license MIT');
const validate = spawnSync(process.execPath, [join(repo, 'node_modules/@anthropic-ai/mcpb/dist/cli/cli.js'), 'validate', join(claudeRoot, 'manifest.json')], { encoding: 'utf8', windowsHide: true });
check(validate.status === 0, `MCPB: official \`mcpb validate\` accepts manifest.json ${validate.status ? validate.stdout + validate.stderr : ''}`.trim());
check(manifest.server?.type === 'node' && manifest.server.entry_point === 'server/index.cjs' && manifest.server.mcp_config?.command === 'node' && manifest.server.mcp_config.args?.[0] === '${__dirname}/server/index.cjs', 'MCPB: node server via ${__dirname} (Claude built-in Node)');
check(JSON.stringify(manifest.tools?.map(tool => tool.name)) === '["get_board_recipe","show_board","show_code_map","open_saved_board","open_local_viewer"]', 'MCPB: manifest lists the model tools (get_board_recipe, show_board, show_code_map, open_local_viewer)');
check(manifest.prompts?.[0]?.name === 'board_of_my_changes' && /get_board_recipe/.test(manifest.prompts[0].text) && !/show_git_changes|Открыть с кодом/.test(JSON.stringify(manifest)), 'MCPB: manifest declares the board_of_my_changes prompt; nothing of the rejected 0.3.0 Git projection');
check(['SKILL.md', 'analysis-contract.md', 'code-map.md'].every(name => existsSync(join(claudeRoot, 'server/recipe', name))) && readFileSync(join(claudeRoot, 'server/recipe/analysis-contract.md'), 'utf8') === readFileSync(join(repo, 'skill/code-lens/references/analysis-contract.md'), 'utf8'), 'MCPB: recipe for get_board_recipe = plugin skill + the real analysis contract and Code Map guide');
const packagedViewer = readFileSync(join(claudeRoot, 'server/ui/viewer.html'));
check(sha256(packagedViewer) === sha256(readFileSync(join(pkgDir, FILES.viewer))) && /connect-src 'none'/.test(packagedViewer.toString('utf8')), 'CodeLens-Viewer.html equals the packaged offline viewer and forbids network access (CSP)');
const bundleText = readFileSync(join(claudeRoot, 'server/index.cjs'), 'utf8');
check(!/^\s*(import|export)\s[^(]/m.test(bundleText) && !/^await\s/m.test(bundleText), "MCPB: server is one CommonJS file (no ESM / top-level await for Claude's built-in Node)");
await mcpCheck('MCPB server', {
  command: process.execPath, // stands in for Claude Desktop's built-in Node
  args: manifest.server.mcp_config.args.map(arg => arg.replaceAll('${__dirname}', claudeRoot)),
  cwd: elsewhere, boardFile: join(claudeRoot, BOARD_REL),
});
boardCheck('MCPB server', join(claudeRoot, 'server', 'index.cjs'));
check(!/show_git_changes|code_lens_git_view|code-lens-git-projection|git-card/.test(bundleText + readFileSync(join(claudeRoot, 'server/ui/board.html'), 'utf8')), 'MCPB: no rejected 0.3.0 Git projection code in the server or the view');

// ---- 2. Codex local marketplace (.zip) -------------------------------------------------------------------
const codexRoot = join(work, 'Codex маркетплейс');
const codexNames = unpack(join(pkgDir, FILES.codex), codexRoot);
treeCheck('Codex ZIP', codexNames, codexRoot, [/^\.agents\/plugins\/marketplace\.json$/, /^plugins\/code-lens\/(plugin|mcp)\.json$/, /^plugins\/code-lens\/server\/index\.cjs$/, /^plugins\/code-lens\/server\/ui\/(board|viewer)\.html$/, /^plugins\/code-lens\/server\/boards\/mcp-demo\.fixture\.codelens\.json$/, /^plugins\/code-lens\/(LICENSE|THIRD_PARTY_NOTICES)\.txt$/, /^plugins\/code-lens\/assets\/[\w.-]+\.png$/, /^plugins\/code-lens\/skills\/code-lens\/SKILL\.md$/, /^plugins\/code-lens\/skills\/code-lens\/references\/(analysis-contract|code-map)\.md$/, /^plugins\/code-lens\/server\/recipe\/(SKILL|analysis-contract|code-map)\.md$/]);
const market = JSON.parse(readFileSync(join(codexRoot, '.agents/plugins/marketplace.json'), 'utf8'));
const entry = market.plugins?.find(item => item.name === 'code-lens');
check(market.name === 'code-lens-demo' && entry?.source?.source === 'local' && /^\.\/[^.]/.test(entry.source.path ?? '') && entry.policy?.installation && entry.policy?.authentication && entry.category, 'Codex: marketplace.json entry (local ./ path, policy, category)');
const pluginRoot = resolve(codexRoot, entry?.source?.path ?? 'missing');
check(pluginRoot.startsWith(codexRoot + sep) && existsSync(join(pluginRoot, 'plugin.json')), 'Codex: source.path stays inside the marketplace root');
const plugin = JSON.parse(readFileSync(join(pluginRoot, 'plugin.json'), 'utf8'));
licenceCheck('Codex ZIP', pluginRoot);
check(plugin.$schema === 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json' && plugin.name === 'code-lens' && /^\d+\.\d+\.\d+/.test(plugin.version) && plugin.extensions?.['com.openai']?.interface?.displayName, 'Codex: portable plugin.json (schema, name, version, interface)');
const mcp = JSON.parse(readFileSync(join(pluginRoot, 'mcp.json'), 'utf8'));
const server = mcp.mcpServers?.['code-lens'];
check(mcp.$schema === 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json' && server?.type === 'stdio' && server.command === 'node' && server.args?.[0] === '${PLUGIN_ROOT}/server/index.cjs' && server.cwd === '${PLUGIN_ROOT}', 'Codex: mcp.json stdio entry with ${PLUGIN_ROOT}');
const expand = (value, root) => value.replaceAll('${PLUGIN_ROOT}', root);
const skillText = existsSync(join(pluginRoot, 'skills/code-lens/SKILL.md')) ? readFileSync(join(pluginRoot, 'skills/code-lens/SKILL.md'), 'utf8') : '';
check(/^---\r?\nname: code-lens\r?\ndescription: .*board/m.test(skillText) && skillText.includes('get_board_recipe') && skillText.includes('show_board') && !/installation\.json|apps\/cli|show_git_changes/.test(skillText) && existsSync(join(pluginRoot, 'skills/code-lens/references/analysis-contract.md')), 'Codex: plugin ships its own skill skills/code-lens (recipe -> show_board, real contract in references/, no checkout path)');
check(/Make a Code Lens board of my changes/.test(JSON.stringify(plugin.extensions?.['com.openai']?.interface?.defaultPrompt ?? [])), 'Codex: default prompt "make a board of my changes"');
check(!/[\u0400-\u04FF]/.test(JSON.stringify(plugin)) && !/[\u0400-\u04FF]/.test(JSON.stringify(manifest)), 'Codex plugin.json and MCPB manifest: English names, descriptions and prompts only');
await mcpCheck('Codex server (absolute path, unrelated cwd)', { command: process.execPath, args: server.args.map(arg => expand(arg, pluginRoot)), cwd: elsewhere, boardFile: join(pluginRoot, BOARD_REL) });
await mcpCheck('Codex server (relative path, cwd=${PLUGIN_ROOT})', { command: process.execPath, args: ['server/index.cjs'], cwd: expand(server.cwd, pluginRoot), boardFile: join(pluginRoot, BOARD_REL) });

// ---- 2b. Codex Direct ZIP: Codex Desktop "Plugins -> Add -> New plugin" (format live-imported with 0.4.0) ------
// One plugin at the ZIP root (plugin.json, mcp.json, server/, skills/), no marketplace wrapper, the same bytes as the
// plugin folder of the marketplace ZIP, and the same server end to end.
const directName = `CodeLens-Codex-${plugin.version}-Direct.zip`;
check(existsSync(join(pkgDir, directName)), `Codex Direct: ${directName} present (version from plugin.json)`);
if (existsSync(join(pkgDir, directName))) {
  check(readFileSync(join(pkgDir, FILES.sums), 'utf8').split(/\r?\n/).some(line => line === `${sha256(readFileSync(join(pkgDir, directName)))} *${directName}`), `SHA256 matches for ${directName}`);
  const directRoot = join(work, 'Codex прямой плагин');
  const directNames = unpack(join(pkgDir, directName), directRoot);
  licenceCheck('Codex Direct ZIP', directRoot);
  treeCheck('Codex Direct ZIP', directNames, directRoot, [/^(plugin|mcp)\.json$/, /^server\/index\.cjs$/, /^server\/ui\/(board|viewer)\.html$/, /^server\/boards\/mcp-demo\.fixture\.codelens\.json$/, /^server\/recipe\/(SKILL|analysis-contract|code-map)\.md$/, /^skills\/code-lens\/SKILL\.md$/, /^skills\/code-lens\/references\/(analysis-contract|code-map)\.md$/, /^(LICENSE|THIRD_PARTY_NOTICES)\.txt$/]);
  const marketPlugin = codexNames.filter(name => name.startsWith('plugins/code-lens/')).map(name => name.slice('plugins/code-lens/'.length)).sort();
  const sameBytes = JSON.stringify([...directNames].sort()) === JSON.stringify(marketPlugin) && directNames.every(name => sha256(readFileSync(join(directRoot, name))) === sha256(readFileSync(join(pluginRoot, name))));
  check(sameBytes && ['plugin.json', 'mcp.json', 'server/index.cjs', 'skills/code-lens/SKILL.md'].every(name => directNames.includes(name)), 'Codex Direct: plugin files at the ZIP root, no .agents/ or plugins/ wrapper, byte-identical to the marketplace plugin');
  boardCheck('Codex Direct server', join(directRoot, 'server', 'index.cjs'));
}

// ---- 3. optional: real Codex CLI install/remove in a throwaway CODEX_HOME ---------------------------------
function findCodex() {
  if (process.env.CODEX_EXE) return process.env.CODEX_EXE;
  const apps = 'C:\\Program Files\\WindowsApps';
  if (process.platform === 'win32') {
    try { for (const dir of readdirSync(apps).filter(name => /^OpenAI\.Codex_/.test(name)).sort().reverse()) { const exe = join(apps, dir, 'app', 'resources', 'codex.exe'); if (existsSync(exe)) return exe; } } catch { /* WindowsApps is usually not listable */ }
    // Codex Desktop (Store app) ships the CLI inside its package; ask Windows where the package lives (read-only).
    const appx = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1).InstallLocation'], { encoding: 'utf8', windowsHide: true, timeout: 30_000 });
    const exe = appx.stdout?.trim() ? join(appx.stdout.trim(), 'app', 'resources', 'codex.exe') : '';
    if (exe && existsSync(exe)) return exe;
  }
  const probe = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['codex'], { encoding: 'utf8', windowsHide: true });
  return probe.status === 0 ? probe.stdout.split(/\r?\n/)[0].trim() : undefined;
}
const realConfig = join(homedir(), '.codex', 'config.toml');
const realBefore = existsSync(realConfig) ? sha256(readFileSync(realConfig)) : 'absent';
const codexExe = findCodex();
if (!codexExe) skip('Codex CLI not found (set CODEX_EXE); install/remove not exercised');
else {
  const home = join(work, 'codex home тест');
  mkdirSync(home, { recursive: true });
  const env = { ...process.env, CODEX_HOME: home };
  const run = (...args) => { const r = spawnSync(codexExe, args, { env, cwd: elsewhere, encoding: 'utf8', windowsHide: true, timeout: 60_000 }); return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.split(/\r?\n/).filter(line => !line.startsWith('WARNING: proceeding')).join('\n') }; };
  const version = run('--version').out.trim();
  const added = run('plugin', 'marketplace', 'add', codexRoot);
  check(added.code === 0, `Codex CLI (${version}): plugin marketplace add "<path with spaces/Cyrillic>" ${added.code ? added.out : ''}`.trim());
  const listed = run('plugin', 'marketplace', 'list');
  check(listed.code === 0 && listed.out.includes('code-lens-demo'), 'Codex CLI: marketplace list shows code-lens-demo');
  const plugins = run('plugin', 'list');
  check(plugins.code === 0 && plugins.out.includes('code-lens'), `Codex CLI: plugin list shows code-lens ${plugins.code ? plugins.out : ''}`.trim());
  const install = run('plugin', 'add', 'code-lens@code-lens-demo');
  check(install.code === 0, `Codex CLI: plugin add code-lens@code-lens-demo ${install.code ? install.out : ''}`.trim());
  const cache = join(home, 'plugins', 'cache', 'code-lens-demo', 'code-lens');
  const installed = existsSync(cache) ? readdirSync(cache).map(name => join(cache, name)).find(dir => existsSync(join(dir, 'mcp.json'))) : undefined;
  check(Boolean(installed), `Codex CLI: installed copy in CODEX_HOME/plugins/cache/code-lens-demo/code-lens/${installed ? relative(cache, installed) : '?'}`);
  if (installed) await mcpCheck('Codex installed copy', { command: process.execPath, args: server.args.map(arg => expand(arg, installed)), cwd: expand(server.cwd, installed), boardFile: join(installed, BOARD_REL) });
  check(Boolean(installed) && existsSync(join(installed, 'skills', 'code-lens', 'SKILL.md')), 'Codex CLI: installed copy contains the bundled skill');
  if (installed) boardCheck('Codex installed copy', join(installed, 'server', 'index.cjs'));
  const mcpList = run('mcp', 'list', '--json');
  let registered;
  try { registered = JSON.parse(mcpList.out.slice(mcpList.out.indexOf('['))).find(item => item.name === 'code-lens'); } catch { /* checked below */ }
  const t = registered?.transport;
  check(registered?.enabled === true && t?.type === 'stdio' && t.command === 'node' && resolve(t.args?.[0] ?? '') === resolve(installed ?? '?', 'server/index.cjs') && resolve(t.cwd ?? '') === resolve(installed ?? '?'),
    `Codex CLI: \`mcp list\` registers the plugin server with \${PLUGIN_ROOT} expanded to the installed copy ${registered ? '' : mcpList.out.slice(0, 400)}`.trim());
  const removed = run('plugin', 'remove', 'code-lens@code-lens-demo');
  check(removed.code === 0 && !existsSync(installed ?? cache), `Codex CLI: plugin remove deletes the installed copy ${removed.code ? removed.out : ''}`.trim());
  const unmarket = run('plugin', 'marketplace', 'remove', 'code-lens-demo');
  check(unmarket.code === 0 && !run('plugin', 'marketplace', 'list').out.includes('code-lens-demo'), 'Codex CLI: marketplace remove');
}
check((existsSync(realConfig) ? sha256(readFileSync(realConfig)) : 'absent') === realBefore, 'real ~/.codex/config.toml untouched');

// ---- 4. optional: packaged view renders Before/After in local Chrome --------------------------------------
let playwright;
try { playwright = await import('@playwright/test'); } catch { /* optional */ }
if (!playwright) skip('Playwright not installed; Before/After render not checked');
else {
  const child = spawn(process.execPath, [join(pluginRoot, 'server', 'index.cjs'), 'open', '--no-open'], { cwd: elsewhere, windowsHide: true, env: { ...process.env, CODE_LENS_DATA_DIR: join(work, 'data') } });
  let browser;
  try {
    const url = await new Promise((done, failed) => {
      let out = '';
      const timer = setTimeout(() => failed(new Error(`no URL: ${out}`)), 15_000);
      child.stdout.on('data', chunk => { out += chunk; const m = /http:\/\/127\.0\.0\.1:\d+\/v\/[A-Za-z0-9_-]+\//.exec(out); if (m) { clearTimeout(timer); done(m[0]); } });
      child.on('exit', () => failed(new Error(`server exited: ${out}`)));
    });
    browser = await playwright.chromium.launch({ channel: 'chrome' }).catch(() => playwright.chromium.launch());
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
    await page.goto(url);
    await page.locator('.mcp-header', { hasText: 'Code Lens MCP demo (synthetic)' }).waitFor({ timeout: 15_000 });
    const shots = join(repo, '.tmp', 'package-smoke');
    mkdirSync(shots, { recursive: true });
    const after = await page.locator('.cm-line', { hasText: CANARIES[1] }).count();
    await page.screenshot({ path: join(shots, 'packaged-after.png') });
    await page.getByRole('button', { name: 'Show changes' }).click();
    await page.locator('.cm-line', { hasText: CANARIES[0] }).waitFor({ timeout: 5_000 });
    const before = await page.locator('.cm-line', { hasText: CANARIES[0] }).count();
    const afterGone = await page.locator('.cm-line', { hasText: CANARIES[1] }).count();
    await page.screenshot({ path: join(shots, 'packaged-before.png') });
    check(after === 1 && before === 1 && afterGone === 0, `packaged view renders After, then Before in local Chrome (screens: ${relative(repo, shots)})`);
  } catch (error) { fail(`packaged view in browser: ${error.message}`); }
  finally { await browser?.close().catch(() => {}); child.kill(); await new Promise(done => (child.exitCode !== null ? done() : child.once('exit', done))); }
}

// ---- 5. optional: simulated MCP Apps hosts (real AppBridge in Chrome) against the unpacked MCPB server -------------
// Models: full result, result without _meta, JSON-text-only result, blocked view tool call, result without board ref.
const playwrightCli = join(repo, 'node_modules', '@playwright', 'test', 'cli.js');
if (!playwright || !existsSync(playwrightCli)) skip('Playwright not installed; simulated host models not run');
else {
  // Host models + commands (focus/Before, on-demand find, unsaved-edits chip), the compact panel and "Open board in browser" on the unpacked MCPB server, and the
  // offline viewer for own boards exactly as delivered (CodeLens-Viewer.html): local file, no network, local copy.
  const fixtures = join(work, 'git панель');
  mkdirSync(fixtures, { recursive: true });
  const sim = spawnSync(process.execPath, [playwrightCli, 'test', 'tests/e2e/mcp-host.spec.ts', 'tests/e2e/mcp-viewer.spec.ts', 'tests/e2e/mcp-board-host.spec.ts', 'tests/e2e/mcp-compact.spec.ts', 'tests/e2e/english-ui.spec.ts', 'tests/e2e/mcp-extended.spec.ts', '--reporter=line'], { cwd: repo, env: { ...process.env, CODE_LENS_MCP_SERVER: join(claudeRoot, 'server', 'index.cjs'), CODE_LENS_VIEWER: join(pkgDir, FILES.viewer), CODE_LENS_TEST_TMP: fixtures, CODE_LENS_DATA_DIR: join(work, 'data'), CODE_LENS_NO_LAUNCH: '1', CODE_LENS_SHOT: (mkdirSync(join(repo, '.tmp', 'package-smoke'), { recursive: true }), join(repo, '.tmp', 'package-smoke')) }, encoding: 'utf8', windowsHide: true, timeout: 400_000 });
  const passed = /(\d+) passed/.exec(sim.stdout ?? '')?.[1];
  check(sim.status === 0 && Number(passed) >= 20, `packaged view in simulated hosts (full, no _meta, JSON text, blocked call -> CL-4, no ref -> CL-3; focus/Before, on-demand find), the compact side panel at 600/380 px (one header row, no persistent search, keyboard, Before/After, frame, zoom; "Open board in browser" opens exactly the shown board: demo, generated, after a change; host refusal shown + Code Lens fallback; host without link support), the agent board of real synthetic changes in the same Code Map (full, no _meta, JSON text: cards with whole bodies, arrows, After/Before, no other view kind; demo unchanged) and the delivered offline viewer: ${passed ?? 0} passed${sim.status ? `\n${(sim.stdout ?? '').split('\n').filter(line => /Error|Expected|Received|\d\)/.test(line)).slice(0, 8).join('\n')}` : ''}`);
}

try { rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { console.log(`NOTE  could not delete ${work}; remove it manually`); }
console.log(`\nPackages: ${pkgDir}\nRESULT: ${failures ? `FAILED (${failures})` : 'OK'}`);
process.exit(failures ? 1 : 0);
