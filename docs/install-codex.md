# Install Code Lens in Codex

Status of 0.7.2: checked with automated tests (simulated host); the owner built a board with it live in Codex Desktop
on a synthetic project. Reopening with 0.7.2 was checked live only in Claude Desktop; with 0.7.1 it was checked in Codex.

## Codex Desktop (recommended)

**You need:** Codex Desktop with plugins, and **Node.js 20 or newer** on `PATH` (check in a terminal: `node -v`).
The plugin starts its local server with the `node` command.

1. Download [CodeLens-Codex-0.7.2-Direct.zip](https://github.com/Kanoel7/codelens/releases/download/v0.7.2/CodeLens-Codex-0.7.2-Direct.zip).
   **Do not unpack it.** Optional: compare `Get-FileHash .\CodeLens-Codex-0.7.2-Direct.zip` (PowerShell) with
   [SHA256SUMS.txt](https://github.com/Kanoel7/codelens/releases/download/v0.7.2/SHA256SUMS.txt).
2. In Codex Desktop open **Plugins → Add → Upload plugin archive**, then pick the ZIP in **New plugin**. Older
   versions may show **New plugin** directly under **Add**.
3. Start a new chat in a project that has uncommitted Git changes.

**Test request:** `Make a Code Lens board of my changes`

**Expected:** the agent calls `get_board_recipe`, reads the diff (read-only), writes an analysis into the Code Lens
drafts folder and calls `show_board`. A panel opens with the Code Map: method cards with whole bodies, call arrows and
the **Show changes** switch. The chat answer contains only the board title and counts, never your code. The board is
named after the change, not "My changes". The agent says the board was sent to the panel; tell it if you do not see it.

**Reopen:** fully quit Codex, start it, open a new chat **in the same project folder** and ask
`Show my last Code Lens board` → the same board opens without rebuilding. In a chat without a project folder the agent
asks which project, or opens the only project's board and tells you whose it is.

**Update:** Plugins → remove Code Lens → add the new Direct ZIP. Saved boards are kept. If Codex still says that
`code-lens` already exists after removal, check **Plugins → Personal → Created by you**. Removing the installed copy
can leave the older personal entry registered. For that case, use the local marketplace package in the next section:
install it using the Codex CLI, then fully quit and reopen Codex Desktop. This does not update the older personal
entry. Do not install both copies at once.
**Remove:** Plugins → remove Code Lens. Your boards stay in the data folder until you delete it (below).

## Codex CLI (terminal)

Checked only automatically (install, server start, remove in a throwaway `CODEX_HOME`); a terminal has no board panel.

1. Download [CodeLens-Codex.zip](https://github.com/Kanoel7/codelens/releases/download/v0.7.2/CodeLens-Codex.zip) and
   unpack it into a folder, e.g. `C:\Tools\CodeLens-Codex`.
2. `codex plugin marketplace add "C:\Tools\CodeLens-Codex"`
3. `codex plugin add code-lens@code-lens-demo`
4. Ask for a board as above. The board is built and saved, but there is no panel: open the saved file from the data
   folder with [CodeLens-Viewer.html](https://github.com/Kanoel7/codelens/releases/download/v0.7.2/CodeLens-Viewer.html)
   (see [boards guide](boards-guide.md)).

Remove: `codex plugin remove code-lens@code-lens-demo`, then `codex plugin marketplace remove code-lens-demo`.

## Where data is stored

| | Windows | macOS (untested) | Linux (untested) |
| --- | --- | --- | --- |
| Saved boards | `%LOCALAPPDATA%\CodeLens\boards` | `~/Library/Application Support/CodeLens/boards` | `$XDG_DATA_HOME/code-lens/boards` (default `~/.local/share/code-lens/boards`) |
| Agent drafts | `...\CodeLens\drafts` | `.../CodeLens/drafts` | `.../code-lens/drafts` |

Delete that folder to remove all boards. Code Lens writes nowhere else and never into your project.

## Troubleshooting

- **No panel, only text:** fully quit and restart Codex, then try again in a new chat.
- **The server does not start / "node" not found:** install Node.js 20+ (LTS) and restart Codex.
- **"The app did not open the link":** click **Open through Code Lens** in the panel.
- **"This showing of the board has expired":** ask the agent to open the board again; it reopens without rebuilding.
- **"The map did not load (CL-…)":** CL-1 no connection to the app, CL-2 no tool result, CL-3 no board reference,
  CL-4 the app blocked the panel's request, CL-5 showing expired, CL-6 the board failed validation. Report the code
  with a screenshot; it contains no code.
- **Board validation errors:** the agent should fix its analysis file and call `show_board` again; this is expected.
