# Board file format

Code Lens has one portable file: a **board**, saved as `<name>.codelens.json` with `format: "code-lens-board"`, `formatVersion: "3.0.0"`. The agent writes a compact analysis, the MCP server (`packages/analysis`) turns it into a validated board and saves it, and the view shows it. There are no separate report, overlay or bundle files any more.

```json
{
  "format": "code-lens-board",
  "formatVersion": "3.0.0",
  "boardId": "shop-availability-fixture",
  "title": "Shop availability",
  "createdAt": "2026-11-03T00:00:00Z",
  "updatedAt": "2026-11-03T12:00:00Z",
  "analysis": { "producer": {}, "analysisStrategy": "forensic", "repository": {}, "snapshot": {}, "shared": {}, "views": { "codeMap": {} } },
  "canvas": {}
}
```

A board has two layers:

- **`analysis`**: the source-backed facts. It is validated and hashed, and the viewer never changes it. `shared` holds task and handoff context, files, methods, method versions, UTF-8 source blobs, source references, claims, checks and coverage. `views.codeMap` (`schemaVersion: "2.2.0"`, optional) holds frames, cards, edges, notes and sections; it is the only view. New view keys are accepted as opaque JSON values and preserved at export. A board you create by hand has an empty analysis with `analysisStrategy: "manual"`.
- **`canvas`**: everything the user did on the board. It is sanitized on import, so unknown keys are dropped, and it never changes a source fact (see below).

The authoritative Zod implementation is `packages/report-schema/src/index.ts` (`boardSchema`, `validateBoard`, `loadBoardFile`). Its generated JSON Schema is `packages/report-schema/board.schema.json`. `sourceBlobs[].contentHash` is SHA-256 of UTF-8 source text with CRLF normalized to LF. A captured method version must point to a blob on the same side with the same hash. A source reference tied to a captured symbol must match the stored line hash and line range. Cross references use stable IDs, never array positions. A `source_resolved` call edge must start at a captured line of the caller card; the compact packager also checks that the line names the callee. Card `methodChange` is recomputed with `classifyMethodChange` from method versions, and an uncaptured side (`unresolved`, `restricted`, `too_large`) yields `unknown`, never `added`.

Before and After are the two sides of the same change. A method can be absent on either side. Card source comes only from the board's analysis. Hashes establish content integrity, not authorship or execution truth.

## Code Map: one board, frames per flow

A board is one 2D space. The skill puts each flow it analyses into its own **frame** on that board instead of making several boards.

- `frames[]`: `id`, `title`, `summary`, `entryCardId` (must be a card of this frame), `limitations`, optional `placement` (`flow` default | `side`: a context frame of an extended board, drawn in a column left of the flow frames). Frames carry no coordinates. The viewer lays each frame out on its own and stacks frames top to bottom.
- `cards[]`: `frameId` (or `null` for a card outside any frame), `symbolId` (a `shared.methods` entry, also used for types), `symbolKind` (`method` | `type`), `role` (`flow` = on the executed path, `context` = supporting method or type), `className` (card title and grouping key), `methodChange` (recomputed with `classifyMethodChange`; contradictions are rejected), optional `roleReason`. Source, file and language come from `shared`.
- `edges[]`: `side`, `fromCardId`, `toCardId`, `callsiteRef` (a source ref on that side whose `symbolId` is the caller card's symbol), `kind` (`call` | `reference` | `inherits` | `owns`; the last two are class relations of a side frame, from the declaration/member/creation line that names the target type), `changeKind` of the call line, `epistemicStatus`. Edges may connect cards in different frames.
- `notes[]`: agent-authored text on a card, optionally anchored by `anchorRef` to a line ref of that card, with an optional `color` tone (`gray`, `violet`, `blue`, `green`, `yellow`, `pink`).
- `sections[]` (added in 2.2): an agent-authored name for a run of lines in one card, shown as a toggle list. `id`, `cardId`, `title`, `collapsed` (default `true`), optional `color` tone, and `before` / `after` ranges (`{ startRef, endRef }` or `null`; at least one side). Each ref must be a line ref of the card's own symbol on that side, and a range may not end before it starts. Sections are explanations, not source facts: they only decide how the viewer folds lines. A card shows the analysis sections until the user changes its toggle lists; from then on `canvas.edits.<cardId>.toggles` holds the user's list and wins.

The viewer also derives some display from the analysis without storing anything: every class gets its own default card colour in the order classes first appear (a colour in `edits.<cardId>.color` wins, and `""` means no colour), the card heading drops leading namespaces from the qualified name (`ns::Class::Method()` → `Class::Method()`), and each frame shows its `limitations` inside it, under its cards.

## Canvas (user layer)

`canvas` keys, all optional: `positions.<id>` (`x`, `y` of analysis cards and notes); `frames.<frameId>` (overrides of analysis frames: `x`, `y`, `w`, `h`, `title`, `color`, `hidden`); `customFrames[]` (`id`, `title`, `x`, `y`, `w`, `h`, `color`); `deleted[]` (IDs of analysis cards and arrows the user deleted; they stay in `analysis` and are only left out of the view); `edgeStyles.<edgeId>` (`color`, `dashed`: the user's look for any arrow, from the analysis or drawn); `edits.<cardId>` (`border` — `solid` or `dashed`, `tags` — the chips shown next to the class name, replacing the defaults, `className`, `title`, `file`, `language`, per-side `text`, `hidden` line keys, `color` (`""` turns the class colour off), `highlights[]` with `keys`, `start`, `end`, `color` (optional `kind`: `underline`, `bold` or `italic`; without it the mark is a highlight), and `toggles[]` with `startKeys`, `endKeys`, `title`, `color`, `collapsed`, optional `hidden`); `notes[]` (`id`, `x`, `y`, `text`, `w`, `color`); `noteOverrides.<noteId>` (`text`, `hidden`, `w`, `color`); `customCards[]`; `customEdges[]`; `images[]` (`id`, `assetId`, `x`, `y`, `w`, `h`: one placed picture and its displayed size); `assets.<assetId>` (`mime` of `image/webp`, `image/png`, `image/jpeg` or `image/gif`, pixel `w`/`h`, and `data`: the image bytes as base64 text). `color` on a card tints only its border and class name. Code edits are display-only: they live in `canvas.edits` and never replace the source in `analysis`.

Pictures are stored inside the board JSON, so a board stays one self-contained file. The viewer scales a pasted picture to at most 2560 px on its longest side and re-encodes it as WebP (keeping the original when that is not smaller), which makes a typical screenshot 50–200 KB of base64. An asset ID is a hash of its data, so a picture placed several times or copied is stored once; assets no picture uses are dropped. On import, assets with another MIME type or invalid base64 are dropped, together with the pictures that use them.

## Limits, compatibility and migration

User-drawn arrows in `canvas.customEdges` always start at a code line (`fromKeys`/`fromText`). They end at a method's title or, with `toPort` (`{ side: "n" | "e" | "s" | "w", offset: 0..1 }`), at that point on a picture's edge. They are display-only connections, never source-backed call claims. Earlier files may hold arrows that start at a picture (`fromPort`) or end at a code line (`toKeys`): the former are dropped on import, and the latter end at the method's title.

The schema bounds source blobs and entity counts. An unsupported board major version fails with an explicit error.

Older files are migrated, never silently dropped. `loadBoardFile` accepts a 2.x board (its `views.sequenceDiagram` and the frames' `flowId` are dropped; Code Map and canvas stay as they are), a legacy `code-lens-report` 1.x (its `codeMap.boards` become frames with the same IDs) and a legacy `code-lens-bundle` (the viewer merges its overlay into the canvas). A legacy `code-lens-board-overlay` file on its own is not accepted.

Version 3.0 removed the Sequence Diagram view.
