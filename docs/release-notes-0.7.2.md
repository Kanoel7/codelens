# Code Lens 0.7.2 — first public release

Code Lens built from its own repository, with small fixes from the owner's live test of 0.7.1. Same Code Map view and
board format; no new features.

## Assets

| File | For |
| --- | --- |
| `CodeLens-Codex-0.7.2-Direct.zip` | Codex Desktop: Plugins → Add → New plugin (do not unpack) |
| `CodeLens.mcpb` | Claude Desktop extension (regular chat and Code tab) |
| `CodeLens-Codex.zip` | Codex CLI local marketplace (unpack, `codex plugin marketplace add <folder>`) |
| `CodeLens-Viewer.html` | Offline viewer for `.codelens.json` files (no network) |
| `SHA256SUMS.txt` | Checksums (`Get-FileHash <file>` in PowerShell) |

## What it does

- One interactive Code Map of your current Git changes: whole method bodies, arrows from exact call lines, frames per
  flow, Before/After, explicit limits.
- Saved boards reopen from the chat after a restart (by name, day or "last"); the agent asks when several match.
- Extended board only on explicit request.
- The model receives only titles and counts; code and notes go only to the panel.

## Fixed after the live test of 0.7.1

- **Functions without a class** (e.g. `cart.js`): `className` of a card is optional in the agent's analysis; it
  defaults to the file name without extension (`cart`). The first `show_board` no longer fails with a missing class
  name. The board file format is unchanged.
- **"Show my last board":** the agent passes the project of the current working folder and does not guess it. Without a
  working folder, boards of several projects are never mixed (the agent asks which project); when only one project
  matches, the board opens and the result names the project (`Project: <name>`), so the agent tells you whose board it is.
- **No yes/no question after showing a board:** the agent says the board was sent to the panel and that you can tell it
  if you do not see it (the app does not confirm the display).

## Compatibility

- Board file format unchanged: `code-lens-board` 3.0.0. Boards saved by 0.6.0 and 0.7.x open; older 2.x boards and 1.x
  reports are migrated on load.
- Data folder unchanged: `%LOCALAPPDATA%\CodeLens` on Windows.
- Install ids unchanged (`code-lens-demo` for the MCPB and the CLI marketplace, `code-lens` for the plugin). Claude
  Desktop may still list an older build as a separate entry: uninstall older Code Lens entries before installing.

## Licence

MIT. Every package ships the root `LICENSE` as `LICENSE.txt`, next to `THIRD_PARTY_NOTICES.txt` with the licences of
bundled components.

## Verified

- Automated, on this exact build: unit tests (schema, analysis packaging incl. functions without classes, MCP server
  over stdio with synthetic Git repositories: build, save, reopen after restart without drafts, project rules for "last
  board", choices, normal vs extended, model-facing privacy), the package smoke on unpacked packages (`mcpb validate`,
  archive allowlist, licence and notices, no machine paths, checksums, Codex CLI install/remove in a throwaway
  `CODEX_HOME`, view in a simulated MCP Apps host with a real AppBridge).
- Live: the owner checked 0.7.2 on a synthetic project: building a board in Codex Desktop, and building and reopening
  one in the Code tab of Claude Desktop. Reopening in Codex Desktop with 0.7.2 and the regular Claude chat were not
  checked live (0.7.1 was checked live in both Desktop apps).

## Known limits

- Claude Code in a terminal is not supported; the terminal Codex CLI has no board panel (open saved boards in the
  offline viewer).
- macOS and Linux are untested.
- A board is a static, source-backed view, not a runtime trace.
