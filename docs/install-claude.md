# Install Code Lens in Claude Desktop

Works in the **regular chat** and the **Code tab** of Claude Desktop. The `.mcpb` file is a Claude Desktop extension.
**Claude Code in a terminal is a different client** and is not supported by this release.

Status of 0.7.2: checked with automated tests (simulated host); the owner built and reopened a board with it live in the
Code tab of Claude Desktop on a synthetic project. The regular chat was checked live only with an earlier test build.

**You need:** Claude Desktop with extensions. No Node.js install is needed: extensions run on Claude's built-in Node.js.

1. Download [CodeLens.mcpb](https://github.com/Kanoel7/codelens/releases/download/v0.7.2/CodeLens.mcpb). Optional:
   compare `Get-FileHash .\CodeLens.mcpb` (PowerShell) with
   [SHA256SUMS.txt](https://github.com/Kanoel7/codelens/releases/download/v0.7.2/SHA256SUMS.txt).
2. In Claude Desktop open **Settings → Desktop app → Extensions → Manage**. If an older **Code Lens** is listed, click
   **Uninstall** first: different builds can be installed side by side as two separate entries.
3. Then **Advanced settings → Extension Developer → Install Extension…**, pick `CodeLens.mcpb`, check the version
   (0.7.2) and click **Install**. In the older settings layout the path starts at **Settings → Extensions**.
4. Start a new chat (or a session in the Code tab) in a project with uncommitted Git changes.

**Test request:** `Make a Code Lens board of my changes`

**Expected:** Claude calls `get_board_recipe` (the extension supplies the recipe), reads the diff (read-only), writes an
analysis into the Code Lens drafts folder and calls `show_board`. A panel opens with the Code Map: method cards with
whole bodies, call arrows and the **Show changes** switch. The answer contains only the title and counts and says the
board was sent to the panel; tell Claude if you do not see it.

**Reopen:** fully quit Claude Desktop, start it, open a new chat **in the same project folder** and ask
`Show my last Code Lens board` → the same board opens without rebuilding. In a chat without a project folder Claude
asks which project, or opens the only project's board and tells you whose it is.

**Update:** in the same Extensions list: Code Lens → **Uninstall** (every Code Lens entry), then install the new
`CodeLens.mcpb`. Saved boards stay.
**Remove:** Code Lens → **Uninstall**. Boards stay in the data folder until you delete it.

## Where data is stored

Windows: `%LOCALAPPDATA%\CodeLens\boards` (saved boards) and `%LOCALAPPDATA%\CodeLens\drafts` (agent drafts).
macOS (untested): `~/Library/Application Support/CodeLens`. Delete the folder to remove all boards.

## Troubleshooting

- **No panel, only text:** fully quit Claude Desktop (also from the tray) and restart; try again in a new chat.
- **The extension is missing in a chat:** check that it is enabled in the Extensions list.
- **"The app did not open the link":** click **Open through Code Lens**.
- **"The map did not load (CL-…)":** see the code list in [the Codex guide](install-codex.md#troubleshooting); the
  codes are the same.
