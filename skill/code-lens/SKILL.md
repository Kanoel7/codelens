---
name: code-lens
description: Make a Code Lens board (Code Map of whole method bodies with call arrows, Before/After) of the user's current Git changes and open it in the Code Lens map view, or reopen a saved board. Use when the user asks for a Code Lens board, map or diagram of their changes, an extended board, or to show/open an earlier board.
---

# Code Lens: board of the current changes

You build the board yourself from the repository you are working in; the Code Lens MCP server only validates it and
opens it in its map view (the same Code Map as the demo). Read-only: do not edit, stage, commit, clean, reset or run
project code while making it. The user may ask in any language; the board interface is English, the board's title and
notes follow the user's language.

## Open or build?

- **Open** an existing board when the user asks to show, open or go back to one ("show yesterday's board", "open the
  discount board and go to discount()", "покажи вчерашнюю доску", "открой доску про скидку и перейди к discount"):
  call `open_saved_board` with `project` = the repository name of the current working folder (its git top-level
  folder name, or the folder name; never guessed from memory or earlier chats; omit it when there is no working
  folder), the name words as `query`, `day` (`today`, `yesterday`, `YYYY-MM-DD`) with the user's IANA `timezone` when known, or `latest: true`,
  and `focus` (method/class/frame) when they name one. Do not run git and do not rebuild for this. If the result lists
  `choices` or `projects`, show them briefly and ask which one, then call again with the chosen `id`; never pick one
  yourself. When the result names the project (`Project: …`), tell the user whose board was opened. If nothing
  matches, say so and offer to build a new board.
- **Build** only when the user asks to make/build a board: the steps below.

## Name

Set `"title"` to a short name of the behaviour or change the board shows, in the user's language ("Checkout caps big
orders before the discount", "Скидка для больших заказов"), never "My changes", a date or an id (show_board refuses
those). If the user named the board, use their name. Each build is saved as a new board; older boards keep their names.

## Normal or extended

- **Normal** (default, also for large diffs): the changed flows, the method that triggers each flow and the context a
  step cannot be understood without.
- **Extended board** only when the user explicitly asks for an extended board ("make an extended Code Lens board",
  "построй расширенную доску моих изменений"); never because the diff is large, by habit or by default. On the same
  board it adds:
  1. Unchanged callers, helpers and types/config without which the system-level change is unclear, as `role: "context"`
     cards with whole bodies and exact lines (the viewer marks them unchanged, apart from changed code).
  2. A few short notes anchored to the lines that matter: why the line matters and what now behaves differently.
  3. One side frame with `"placement": "side"` (drawn left of the flows), e.g. "Who owns the pricing logic":
     `kind: "type"` cards with the real class declarations, and edges `kind: "inherits"` (from the derived class's
     declaration line that names its base) and `kind: "owns"` (from the member, field or creation line that names the
     owned/created type), `epistemicStatus: "source_resolved"` only when that line proves it. Keep inherits, owns and
     calls apart. No classes or no proved relation: show the real context that holds the responsibility and say what
     is unknown in the frame's `limitations`; never invent a hierarchy.
  4. A short `Not shown: …` line in the main frame's `limitations`: what was left out (files, flows) and why. Not a
     project dump: only what the change touches.

## Build steps

1. Call the Code Lens tool `get_board_recipe` once. Its first line is `Drafts folder: <path>`: the only folder where
   `show_board` reads drafts. It also returns this recipe with the analysis contract and the Code Map guide.
2. Look at the change: `git --no-optional-locks status --porcelain` and `git --no-optional-locks diff` (working
   changes against HEAD; `--cached` when the user asks for staged changes). Identify one to five focused flows.
3. For each flow capture **whole** method bodies (and types the flow reads) with exact start lines: Before with
   `git --no-optional-locks show HEAD:<relative-path>` (staged: Before from `HEAD:`, After from `:<relative-path>`),
   After from the working file. Capture Before also for unchanged callees. Mark a side `absent` only when the method
   did not exist there. Record the exact caller line of each call. Do not guess calls: use `static_possible` or
   `unresolved` with a frame limitation when a target cannot be proved.
4. Lay the flows out as frames of one Code Map (`codeMap.frames`): entry method, flow cards, context cards, call
   edges from exact lines, sections and a few short notes, as described in the contract and guide below. No
   coordinates or colours for cards.
5. Write the compact analysis JSON (UTF-8) into the drafts folder, e.g. `<drafts>/checkout-discount.json`, never into
   the project. Then call `show_board` with `{"file": "checkout-discount.json"}` (the plain file name only).
6. If `show_board` reports a validation problem (a line outside a captured method, a call line that does not name
   the callee, a relation line that does not name the type, a generic title, an unknown card), fix the analysis file
   and call `show_board` again.
7. The result contains the board title and counts only. Say the board was sent to the Code Lens panel and that the
   user can tell you if they do not see it; the client does not confirm the display, so do not claim it is visible
   and do not ask a yes/no question about it. Never paste
   source code, diffs or board JSON into Code Lens tool arguments or the chat.

A static path is not a runtime trace. Unknowns and limited coverage are valid outcomes; list them in the frame
`limitations`.
