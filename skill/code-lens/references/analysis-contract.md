# Compact analysis input for `code-lens generate`

Save UTF-8 JSON. The CLI turns it into one board file (`format: code-lens-board`, `formatVersion: 3.0.0`) and creates the board ID, SHA-256 hashes, source blobs, method versions and source references. Use stable IDs within this input.

```json
{
  "title": "Shop availability",
  "strategy": "forensic",
  "repository": {"name": "my-project", "branch": "feature/shop", "scope": "working", "baseCommit": "<HEAD OID>", "targetCommit": null},
  "task": {"status": "not_provided"},
  "agentContext": {"handoffStatus": "unavailable", "agentEvents": [], "decisions": [], "reviewFindings": []},
  "files": [{"path": "Source/UI/ShopWidget.cpp", "language": "cpp", "classNames": ["UShopWidget"]}],
  "methods": [{
    "id": "update-button", "qualifiedName": "UShopWidget::UpdateButtonState()", "signature": "void UShopWidget::UpdateButtonState()", "filePath": "Source/UI/ShopWidget.cpp",
    "before": {"sourceText": "void UShopWidget::UpdateButtonState()\n{\n    DoWork();\n}", "startLine": 10},
    "after": {"sourceText": "void UShopWidget::UpdateButtonState()\n{\n    DoWork();\n}", "startLine": 10}
  }],
  "codeMap": {"frames": [ … see below … ]}
}
```

Optional `title` names the board (default: the single frame's title, else the repository name); optional `boardId` fixes its ID. The input may instead be a complete Code Lens board (or an older 2.x board or 1.x report, which is migrated); the CLI validates and saves it without inference.

Keep full source methods, not excerpts. Set `before` or `after` to null if absent or unavailable, and add `beforeStatus` / `afterStatus` as `absent`, `restricted`, `unresolved`, or `too_large`, explaining the limit in `limitations`. The default for a null side is `unresolved` (not captured). Use `absent` only when Git shows the method did not exist on that side: a card is shown as a NEW METHOD only when `before` is null with `beforeStatus: "absent"` and `after` is captured. Capture Before source for every existing method, including unchanged callees, so a new call to an existing method is not confused with a new method.

## `codeMap`: one board, one frame per flow

```json
"codeMap": {"frames": [{
  "id": "shop-frame", "title": "Shop availability", "summary": "…", "entryMethodId": "update-button", "limitations": [],
  "cards": [
    {"id": "c-update", "methodId": "update-button", "role": "flow", "className": "UShopWidget"},
    {"id": "c-subsystem", "methodId": "shop-subsystem-class", "kind": "type", "role": "context", "className": "UShopSubsystem", "roleReason": "Declares Market read by HasMarket()"}
  ],
  "edges": [{"id": "e1", "side": "after", "from": "c-update", "to": "c-has-market", "callsiteLine": 12, "kind": "call", "changeKind": "added", "epistemicStatus": "source_resolved"}],
  "notes": [{"id": "n1", "cardId": "c-update", "side": "after", "line": 13, "text": "Branches on market availability", "color": "yellow"}],
  "sections": [
    {"id": "s1", "cardId": "c-update", "title": "Market built → shop available", "open": true, "color": "blue", "before": {"start": 11, "end": 12}, "after": {"start": 13, "end": 17}},
    {"id": "s2", "cardId": "c-update", "title": "NEW: no Market → button off", "color": "green", "after": {"start": 18, "end": 22}}
  ]
}]}
```

Put each flow in its own frame; all frames end up on the same board, stacked top to bottom. Card, edge and note IDs must be unique across all frames, and an edge may point at a card in another frame. Every card's `methodId` must be in `methods` with full Before/After source (types too).

- **Class name**: `className` groups and colours cards. For functions without a class and for modules, give the file name without its extension (`cart.js` → `cart`) or omit it (that is the default); never invent a class.
- **Entry**: `entryCardId` names the frame's entry card; `entryMethodId` names the entry method instead (the card for that method). Without either, the frame's first card is the entry.
- **Lines**: `callsiteLine` and note `line` are absolute file lines inside the captured method on that side. The CLI hashes them into source refs, rejects lines outside the method, and for `source_resolved` call edges checks that the line names `Callee(`.
- **Change**: `changeKind` describes the call line (an `added` call is a new callsite), not the callee. The CLI computes each card's `methodChange` (`added`, `removed`, `modified`, `unchanged`, `unknown`) from the captured versions; do not supply it.
- **Sections**: a named run of lines inside one card, shown as a toggle list. Give `before` and/or `after` as absolute `start`/`end` lines inside the captured method on that side (at least one side; a section that exists only in new code has only `after`). `open: true` shows it expanded, otherwise it starts folded. Sections may nest but must not cross. The CLI hashes both ends into source refs and rejects lines outside the method.
- **Colours**: notes and sections take an optional `color` tone: `gray`, `violet`, `blue`, `green`, `yellow` or `pink`. Card colours are not sent: the viewer colours cards by class.
- **Side frame and class relations** (extended boards only, optional and backward compatible): a frame with `"placement": "side"` is drawn in a column left of the flow frames, e.g. "Who owns the pricing logic". Its `kind: "type"` cards hold the real class declarations. Edges `kind: "inherits"` start at the derived class's declaration line that names its base (`class VolumeDiscount extends PriceRule {`) and point at the base's card; `kind: "owns"` start at the member, field or creation line that names the owned/created type (`rule: PriceRule = new VolumeDiscount();`). For `source_resolved` the CLI checks that the line names the target type. The viewer draws them labelled ("inherits" with a hollow head, "owns" with a solid head), apart from call arrows. Without a proved relation, use `static_possible` or leave it out and say what is unknown in the frame's `limitations`.
- **Older input**: the key `boards` is still read as `frames`, and pre-3.0 `flows` are ignored.

See the validated fixture board in `fixtures/boards/` for the resulting output, and [code-map.md](code-map.md) for what to include.
