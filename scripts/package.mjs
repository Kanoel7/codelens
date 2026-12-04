#!/usr/bin/env node
// Builds the installable Code Lens packages from this repository (one source, one command):
//   CodeLens.mcpb        Claude Desktop extension (official `mcpb pack`, runs on Claude's built-in Node)
//   CodeLens-Codex.zip   Codex local marketplace: .agents/plugins/marketplace.json + plugins/code-lens (plugin.json, mcp.json)
//   CodeLens-Codex-<version>-Direct.zip   Codex Desktop: the plugin folder itself at the ZIP root
//   CodeLens-Viewer.html  offline viewer for own .codelens.json files
//   SHA256SUMS.txt
// Usage: npm run build && node scripts/package.mjs [--out <dir>]   (default .tmp/packages; `npm run release` uses release-assets/)
// The server is bundled with all runtime dependencies into ONE file (server/index.cjs): no node_modules, no npm
// at the recipient. Packages contain only the server, the inlined view, the recipe, the synthetic board and notices.
// An existing output folder with foreign files is never overwritten: a new versioned subfolder is used instead.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { zipSync } from 'fflate';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const outArg = args.includes('--out') ? args[args.indexOf('--out') + 1] : undefined;
const VERSION = JSON.parse(readFileSync(join(repo, 'apps/mcp/package.json'), 'utf8')).version;
const OWN = new Set(['CodeLens.mcpb', 'CodeLens-Codex.zip', `CodeLens-Codex-${VERSION}-Direct.zip`, 'CodeLens-Viewer.html', 'SHA256SUMS.txt']);
const UI = join(repo, 'apps/mcp/dist/ui/board.html');
/** Offline viewer for own boards (built with the view, CSP without network): in both packages and next to them. */
const VIEWER = join(repo, 'apps/mcp/dist/ui/viewer.html');
const BOARD = join(repo, 'fixtures/boards/mcp-demo.fixture.codelens.json');
/** Skill shipped inside the Codex plugin (portable plugins discover skills/<name>/SKILL.md). */
const PLUGIN_SKILL = join(repo, 'skill/code-lens/SKILL.md');
/** The board contract and Code Map guide (source of truth: skill/code-lens/references). */
const REFERENCES = ['analysis-contract.md', 'code-map.md'].map(name => join(repo, 'skill/code-lens/references', name));
const DESCRIPTION = 'Code Lens: the agent makes a Code Map board of your code changes (whole methods, call arrows, Before/After) and opens it next to the chat. The model receives only the title and counts, never the board.';
const BOARD_PROMPT = 'Make a Code Lens board of my current Git changes: call the Code Lens tool get_board_recipe, follow it (working changes against HEAD), write the analysis into the Code Lens drafts folder and open it with show_board. Do not paste code into the chat.';

for (const file of [UI, VIEWER, BOARD, PLUGIN_SKILL, join(repo, 'LICENSE'), ...REFERENCES]) if (!existsSync(file)) { console.error(`Missing ${relative(repo, file)}. Run \`npm run build\` first.`); process.exit(1); }
if (readFileSync(UI, 'utf8').includes('missing-build')) { console.error('The view build is a placeholder; run `npm run build`.'); process.exit(1); }

/** Output folder: reuse only if it holds nothing but our own artifacts, otherwise a fresh versioned subfolder. */
function pickOut(base) {
  const foreign = (dir) => existsSync(dir) && readdirSync(dir).some(name => !OWN.has(name));
  if (!foreign(base)) return base;
  for (let n = 1; ; n++) { const dir = join(base, `v${VERSION}-${n}`); if (!foreign(dir) && !existsSync(join(dir, 'SHA256SUMS.txt'))) return dir; }
}
const out = pickOut(resolve(outArg ?? join(repo, '.tmp', 'packages')));
const stage = join(repo, '.tmp', 'package-stage');
rmSync(stage, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// ---- 1. one-file server bundle + licence notices ---------------------------------------------------------
const common = join(stage, 'common');
const bundle = await build({
  // CommonJS, no top-level await: the most compatible entry for Claude Desktop's built-in Node (and any Node >= 20).
  entryPoints: [join(repo, 'apps/mcp/src/index.ts')], outfile: join(common, 'server/index.cjs'),
  bundle: true, platform: 'node', format: 'cjs', target: 'node20', metafile: true, legalComments: 'eof', logLevel: 'warning',
  define: { 'import.meta.url': '__codeLensModuleUrl' },
  banner: { js: "const __codeLensModuleUrl = require('node:url').pathToFileURL(__filename).href;" },
});
mkdirSync(join(common, 'server/ui'), { recursive: true });
mkdirSync(join(common, 'server/boards'), { recursive: true });
copyFileSync(UI, join(common, 'server/ui/board.html'));
copyFileSync(VIEWER, join(common, 'server/ui/viewer.html'));
copyFileSync(BOARD, join(common, 'server/boards/mcp-demo.fixture.codelens.json'));
// The recipe the server returns from get_board_recipe (same text as the Codex plugin skill + references).
mkdirSync(join(common, 'server/recipe'), { recursive: true });
copyFileSync(PLUGIN_SKILL, join(common, 'server/recipe/SKILL.md'));
for (const file of REFERENCES) copyFileSync(file, join(common, 'server/recipe', file.split(/[\\/]/).at(-1)));

/** Third-party packages inside the server bundle (from esbuild's metafile) and inside the view (web dependencies). */
function packagesOf() {
  const found = new Map();
  const add = (dir) => { const pkgFile = join(dir, 'package.json'); if (!existsSync(pkgFile)) return; const pkg = JSON.parse(readFileSync(pkgFile, 'utf8')); if (pkg.name?.startsWith('@code-lens/')) return; found.set(pkg.name, { dir, pkg }); };
  for (const input of Object.keys(bundle.metafile.inputs)) {
    const m = /^(.*?node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+)/.exec(input);
    if (m) add(resolve(repo, m[1]));
  }
  const web = JSON.parse(readFileSync(join(repo, 'apps/web/package.json'), 'utf8')).dependencies;
  for (const name of [...Object.keys(web), 'scheduler']) add(join(repo, 'node_modules', name));
  return [...found.values()].sort((a, b) => a.pkg.name.localeCompare(b.pkg.name));
}
const notices = ['Code Lens bundles the following third-party packages (server/index.cjs, server/ui/board.html and server/ui/viewer.html).', 'Their licence texts are reproduced below as shipped by each package.', ''];
for (const { dir, pkg } of packagesOf()) {
  const licenseFile = readdirSync(dir).find(name => /^(licen[cs]e|copying)(\.|$)/i.test(name));
  notices.push('='.repeat(78), `${pkg.name}@${pkg.version}  (${typeof pkg.license === 'string' ? pkg.license : 'see text'})`, '='.repeat(78));
  notices.push(licenseFile ? readFileSync(join(dir, licenseFile), 'utf8').trim() : `License: ${pkg.license ?? 'unknown'} (no license file shipped by the package)`, '');
}
writeFileSync(join(common, 'THIRD_PARTY_NOTICES.txt'), notices.join('\n'));
// The project's own licence: the root LICENSE (MIT), verbatim. Third-party licences stay in THIRD_PARTY_NOTICES.txt.
copyFileSync(join(repo, 'LICENSE'), join(common, 'LICENSE.txt'));

const copyTree = (from, to) => { for (const entry of readdirSync(from, { withFileTypes: true })) { const a = join(from, entry.name), b = join(to, entry.name); if (entry.isDirectory()) { mkdirSync(b, { recursive: true }); copyTree(a, b); } else copyFileSync(a, b); } };

// ---- 2. Claude Desktop: CodeLens.mcpb ---------------------------------------------------------------------
const claude = join(stage, 'claude');
mkdirSync(claude, { recursive: true });
copyTree(common, claude);
writeFileSync(join(claude, 'manifest.json'), JSON.stringify({
  manifest_version: '0.3',
  name: 'code-lens-demo',
  display_name: 'Code Lens',
  version: VERSION,
  description: DESCRIPTION,
  long_description: 'Code Lens as an MCP App. In a working session ask in any language, e.g. "Make a Code Lens board of my changes". The agent calls get_board_recipe, analyses the Git diff and the changed methods itself (read-only), writes the compact analysis into the Code Lens drafts folder and calls show_board. Code Lens validates it and opens the board in its Code Map view next to the chat: whole method bodies as cards, arrows from exact call lines, frames, Before/After. The model receives only the board title and counts; the board content goes only to the view. Built boards are saved in the Code Lens boards folder. Saved boards reopen from the chat ("show yesterday\'s board", "open the discount board and go to discount()") with open_saved_board; an extended board (side frame of class relations, unchanged context, line notes) is built only on explicit request. Also: a synthetic demo board (show_code_map) and an offline viewer for .codelens.json files (open_local_viewer).',
  author: { name: 'Kanoel7' },
  license: 'MIT',
  repository: { type: 'git', url: 'https://github.com/Kanoel7/codelens' },
  server: { type: 'node', entry_point: 'server/index.cjs', mcp_config: { command: 'node', args: ['${__dirname}/server/index.cjs'] } },
  tools: [
    { name: 'get_board_recipe', description: 'How to make a Code Lens board of the user\'s changes: drafts folder, steps, analysis contract, Code Map guide.' },
    { name: 'show_board', description: 'Build and validate the board from the agent\'s analysis file in the drafts folder and open it in the Code Lens map view; the model gets title and counts only.' },
    { name: 'show_code_map', description: 'Show the synthetic Code Lens demo board (Before/After code map) in an embedded view; optional focus on a method or frame, start on Before or After.' },
    { name: 'open_saved_board', description: 'Reopen a board saved earlier (by project, name words, day or latest; optional focus) without rebuilding; lists short choices instead of guessing.' },
    { name: 'open_local_viewer', description: 'Open the offline viewer where the user picks their own .codelens.json; the board never reaches the chat.' },
  ],
  tools_generated: false,
  prompts: [{ name: 'board_of_my_changes', description: 'Make a Code Lens board of the current uncommitted Git changes of this project and show it in the map view.', text: BOARD_PROMPT }],
  keywords: ['code map', 'code review', 'git', 'diff', 'mcp app'],
  compatibility: { platforms: ['win32', 'darwin', 'linux'], runtimes: { node: '>=20.0.0' } },
}, null, 2) + '\n');
const mcpbCli = join(repo, 'node_modules/@anthropic-ai/mcpb/dist/cli/cli.js');
const packed = spawnSync(process.execPath, [mcpbCli, 'pack', claude, join(out, 'CodeLens.mcpb')], { encoding: 'utf8', windowsHide: true });
if (packed.status !== 0) { console.error(packed.stdout, packed.stderr); process.exit(1); }

// ---- 3. Codex: local marketplace ZIP --------------------------------------------------------------------
const codex = join(stage, 'codex');
const plugin = join(codex, 'plugins/code-lens');
mkdirSync(plugin, { recursive: true });
copyTree(common, plugin);
mkdirSync(join(codex, '.agents/plugins'), { recursive: true });
writeFileSync(join(codex, '.agents/plugins/marketplace.json'), JSON.stringify({
  name: 'code-lens-demo',
  interface: { displayName: 'Code Lens (demo)' },
  plugins: [{ name: 'code-lens', source: { source: 'local', path: './plugins/code-lens' }, policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }, category: 'Productivity' }],
}, null, 2) + '\n');
writeFileSync(join(plugin, 'plugin.json'), JSON.stringify({
  $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
  name: 'code-lens',
  version: VERSION,
  description: DESCRIPTION,
  author: { name: 'Code Lens' },
  keywords: ['code map', 'code review', 'git', 'diff', 'mcp app'],
  extensions: { 'com.openai': { interface: {
    displayName: 'Code Lens',
    shortDescription: 'Code Map board of your changes: whole methods, call arrows, Before/After',
    longDescription: DESCRIPTION,
    developerName: 'Code Lens',
    category: 'Productivity',
    capabilities: ['Read'],
    defaultPrompt: ['Make a Code Lens board of my changes', 'Make a Code Lens board of my staged changes', 'Call show_code_map with board "demo"'],
  } } },
}, null, 2) + '\n');
mkdirSync(join(plugin, 'skills/code-lens'), { recursive: true });
copyFileSync(PLUGIN_SKILL, join(plugin, 'skills/code-lens/SKILL.md'));
mkdirSync(join(plugin, 'skills/code-lens/references'), { recursive: true });
for (const file of REFERENCES) copyFileSync(file, join(plugin, 'skills/code-lens/references', file.split(/[\\/]/).at(-1)));
writeFileSync(join(plugin, 'mcp.json'), JSON.stringify({
  $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
  mcpServers: { 'code-lens': { type: 'stdio', command: 'node', args: ['${PLUGIN_ROOT}/server/index.cjs'], cwd: '${PLUGIN_ROOT}' } },
}, null, 2) + '\n');
/** Deterministic ZIP of a folder (fixed mtime, entries relative to `root`). */
const zipFolder = (root) => {
  const files = {};
  const collect = (dir) => { for (const entry of readdirSync(dir, { withFileTypes: true })) { const full = join(dir, entry.name); if (entry.isDirectory()) collect(full); else files[relative(root, full).replaceAll('\\', '/')] = [new Uint8Array(readFileSync(full)), { mtime: new Date('2026-12-01T00:00:00Z') }]; } };
  collect(root);
  return zipSync(files, { level: 9 });
};
writeFileSync(join(out, 'CodeLens-Codex.zip'), zipFolder(codex));
// Codex Desktop "Plugins -> Add -> New plugin": the plugin folder itself at the ZIP root (plugin.json, mcp.json, server/,
// skills/), no marketplace wrapper. Same bytes as plugins/code-lens/ in the marketplace ZIP (live-imported with 0.4.0).
const DIRECT = `CodeLens-Codex-${VERSION}-Direct.zip`;
writeFileSync(join(out, DIRECT), zipFolder(plugin));

// ---- 4. guide + checksums ---------------------------------------------------------------------------------
copyFileSync(VIEWER, join(out, 'CodeLens-Viewer.html'));
const sums = ['CodeLens.mcpb', DIRECT, 'CodeLens-Codex.zip', 'CodeLens-Viewer.html'].map(name => `${createHash('sha256').update(readFileSync(join(out, name))).digest('hex')} *${name}`);
writeFileSync(join(out, 'SHA256SUMS.txt'), sums.join('\n') + '\n');
rmSync(stage, { recursive: true, force: true });
console.log(`Code Lens packages ${VERSION}:\n  ${out}\n${sums.map(line => `  ${line}`).join('\n')}\nCheck them with: node scripts/smoke-packages.mjs "${out}"`);
