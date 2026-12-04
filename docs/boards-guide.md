# Saved boards, extended boards, local and offline use

## Saved boards

Every board the agent builds is saved as one file `<name>.codelens.json` in the Code Lens boards folder
(`%LOCALAPPDATA%\CodeLens\boards` on Windows). Reopen it later from any new chat, also after restarting the app,
without rebuilding:

- `Show my last Code Lens board`
- `Show yesterday's Code Lens board`
- `Open the board about the discount and go to discount()`

The agent calls `open_saved_board` and does not run Git for this. In a new chat **in the same project folder** it passes
that project, so "my last board" is the newest board of this project. In a chat without a project folder it does not
guess: if boards of several projects match, it asks which project; if only one project has boards, it opens the board
and tells you which project it belongs to. If several boards match, it lists a few choices (title, date) and asks; it
never picks one silently. Boards saved by 0.6.0 and 0.7.x open too.

Edits you make on the board in the panel are not saved back (a "not saved" chip appears after the first edit). To keep
an edited copy, open the saved file in the offline viewer (below) and use **Save a copy**.

## Extended board, only on request

`Make an extended Code Lens board of my changes` builds the same Code Map plus:

- a side frame on the left with the classes involved and labelled `inherits` / `owns` arrows, drawn only from real
  declaration, member or creation lines;
- unchanged callers and helpers without which the change is unclear (marked unchanged);
- a few short notes on the lines that matter;
- a `Not shown: …` line in the main frame's limits.

A normal request never becomes extended because the diff is large.

## Local browser and offline viewer

- **Open board in browser** (panel header) opens the same board on a local `127.0.0.1` page served by the Code Lens
  server of that session.
- `CodeLens-Viewer.html` (also inside both packages) is an offline viewer: open it from disk, pick a `.codelens.json`
  file. Its Content-Security-Policy forbids any network access; the board never leaves that window. **Save a copy**
  downloads the board with your layout; the source-backed analysis is never changed.
- You can also ask the agent: `Open the Code Lens offline viewer` (tool `open_local_viewer`; no path is sent to the chat).

## What the model sees

The Code Lens tools return to the model only the title, counts and, when needed, short choices. Code and notes reach
only the panel through app-only tools. This is a property of the Code Lens protocol. It does not prove that the host app
or the agent do not process your code: the agent reads your diff to build the board, and the host renders the panel.

## Limits

A board is a static, source-backed picture of a change, not a runtime trace. Calls that cannot be proved from the
source are marked as possible or unresolved, and every frame lists its limitations.
