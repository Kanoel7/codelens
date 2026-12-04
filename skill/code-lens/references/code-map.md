# Code Map board: what to put on it

The Code Map is one 2D board of **whole** method (and type) bodies. Each flow you analyse goes into its own **frame** on that board (`codeMap.frames`), like frames in Miro: the frame titles the flow and groups its cards, and the user can move a frame with everything in it. Each card shows `Class::Method()` as its heading, the class, file and language below, and the full source. Arrows start at the exact call line inside a card and end at the card that expands the called method. A reader should be able to follow the behaviour by reading cards left to right without opening the repository, and should get the gist from the section titles and notes alone.

## Choosing cards

1. **Start where the behaviour is triggered**, even if that method does not change: the event handler, subscription, tick/timer callback, input action, API endpoint or public method where it begins (for example `OnTimeChanged`, `HandleShopOpened`). Name it with the frame's `entryMethodId` (or `entryCardId`).
2. **Follow calls relevant to that behaviour** (`role: "flow"`). Walk into each callee that decides, transforms or performs part of the behaviour, on both Before and After. Stop at engine/framework/library calls, trivial getters and logging unless they change the outcome.
3. **Add the helpers a step cannot be understood without** (`role: "context"`): checks, filters and path builders whose result the flow depends on (`AllRequirementsFulfilled`, `BuildValidWays`), and the structs/classes/enums whose fields the flow reads or writes (`kind: "type"`). Give each a short `roleReason` in plain words. Arrows to context cards are drawn dashed, so the main path stays readable. Every card must help explain this behaviour; skip unrelated siblings in the same file.
4. **Show loops**: when a callee calls back into an earlier method (an action finishing starts the next one), add that edge too; the viewer draws it as a back arrow.
5. Capture the **full body** of every card on every side where it exists, with exact start lines (Before too for unchanged callees). Use a `methods[]` entry for types as well: `qualifiedName` is the type name, `signature` the declaration line, source is the whole declaration.
6. Typical size: 4–15 cards per frame. If a flow is much larger, split it into several frames on the same board (one per sub-behaviour) rather than dropping bodies. Never make several boards for one change.

## Frames

One frame per idea the reader must understand: the main flow before and after; one frame per scenario when scenarios behave differently, with the outcome in the title ("Save loaded: cells already exist → registered"); a "Where the data comes from" frame when the rule lives in configuration; a "Where this already works" frame when you reuse a neighbouring branch. `summary` is one to three plain sentences on the order of steps and the result. Put every limit or risk in `limitations`, one short sentence each: the viewer prints them inside the frame under its cards.

## Sections (toggle lists)

Split each key method into **sections** so the reader understands it from the section titles and opens one only to see the code (see `sections` in [the analysis contract](analysis-contract.md)):

- Cover the method by meaning: entry checks, getting what it needs, each branch, the loop, the result. Sections may nest (a loop inside a branch) but must not cross. Methods of a few lines need none.
- Title: a short phrase about the role of the block, with an arrow for a condition: "No building → nothing", "Already marked → ignore", "Each consumer → add to candidates". Real names are fine where they help find the code.
- **Open and coloured** (`open: true`) on the path that explains the change; **folded and `gray`** for routine: guard checks in helpers, logging, visuals. A helper's whole body may be one gray section with an honest title ("not relevant to this task").
- New code: its own section titled "NEW: …", `open: true`, `green`, After lines only. Removed code: "REMOVED: …", `pink`, Before lines only. Where a flow or loop **ends** ("All actions done → cycle ends"): `pink`.
- Other key steps: `blue`, `yellow` or `violet`.

## Edges

- One edge per call line per side: `from` caller card, `to` callee card, `callsiteLine` is the absolute file line inside the captured caller on that side. Calls repeated on several lines get several edges.
- `kind: "call"` for invocations. A `source_resolved` call edge must have a line that names `Callee(`. Use `kind: "reference"` for a line that reads/writes a type or member shown by a context card (dashed in the viewer).
- `changeKind` describes the call line: `added` (new callsite in After), `removed` (only in Before), `modified`, `unchanged`. Card `methodChange` (NEW METHOD vs existing) is computed by the CLI from method versions; do not supply it.
- Use `epistemicStatus` honestly: `source_resolved` only when the line provably calls/references the target; otherwise `static_possible` (e.g. virtual dispatch, delegates, Blueprint events) and add a frame limitation.

## Notes

Few, short and on the spot, in the user's language: a caption of 3–12 words anchored with `side` + `line` where a line needs it ("Checks the cooldown and the fire limit", "Updates the cooldown and the counter"). Number the steps of the main path ("1. The player places the building", "2. Last stage built → building ready"). Explain why the line matters, do not retell the code. Do not put the same note on both sides of a changed method where it only helps on one. Colours (`color`): `yellow` explanation, `pink` key point, problem, limit or end of a cycle, `green` new and correct, `blue` a check, limit or condition. Notes are agent-authored explanations, not source facts; keep them factual.

## Layout and what the viewer does

Do not send coordinates, card colours, markers or the user's toggle edits; leave `canvas` empty. The viewer:

- colours every card by its class, one colour per class, so the reader sees where execution moves to another system;
- lays each frame out left→right by call depth from its entry card, pulling each callee down to the line that calls it, so a call chain reads as a staircase; cards of one `className` stay together; frames are stacked top to bottom;
- shows the analysis sections as toggle lists, and each frame's limitations inside it.

The user then moves and resizes frames and cards, recolours or retags cards, restyles arrows, edits cards in place (display only), hides lines, marks code, regroups toggle lists and adds notes, cards, arrows (to cards, pictures or notes) and pictures, and can turn on approximate usage counts that the viewer computes from the code on the board (so callers you include also make those counts more useful; never add reference lists to the analysis yourself). All of that is stored in the same board file under `canvas`, next to your `analysis`, and never changes it. Always produce one board file.
