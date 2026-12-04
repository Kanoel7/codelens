# Development

Code Lens is read-only: the agent of a Codex/Claude session builds one Code Map board (`.codelens.json`,
`format: code-lens-board` 3.0.0) of the user's Git changes, and the MCP server shows it in an MCP App panel.

| Part | Path |
| --- | --- |
| Board schema and validation | `packages/report-schema/src/index.ts` (format: [report-format.md](report-format.md)) |
| Compact analysis → validated board | `packages/analysis/src/index.ts` |
| MCP server (stdio; model gets title/counts, app-only tools carry the board; saved boards) | `apps/mcp/src/` |
| The one view: panel, local browser page, offline viewer | `apps/web/src/mcpApp.tsx`, `CodeMap.tsx`; one HTML via `apps/web/vite.mcp.config.ts` |
| Recipe the agent follows (shipped in both packages) | `skill/code-lens/` |
| Packages / package smoke / pre-publication scan | `scripts/package.mjs`, `scripts/smoke-packages.mjs`, `scripts/check-publish.mjs` |
| README screenshot from the current build | `scripts/screenshot.mjs` → `docs/images/code-map.png` |
| Synthetic fixtures | `fixtures/`, `tests/support/`; regenerate with `npm run fixtures` |

Commands: `npm ci`, `npm run build`, `npm test`, `npm run test:e2e` (Chrome), `npm run release`.
Tests keep their data in `.tmp/` (set `CODE_LENS_TEST_TMP` to put synthetic Git repositories elsewhere) and never
touch the real data folder.

Rules: never mutate an analysed repository; never commit real boards, other projects' source, tokens or `.env` files;
keep the board format and the view unchanged unless a change is deliberate and documented.
