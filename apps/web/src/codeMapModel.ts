import type { CodeLensAnalysis, MethodChange } from '@code-lens/report-schema';
import { unifiedDiff, type DiffLine } from './diff';
import { newId } from './ids';

export { newId };
export type Side = 'before' | 'after';
export type Pos = { x: number; y: number };
export type Rect = { x: number; y: number; w: number; h: number };
export type EdgeCategory = 'newMethod' | 'newCall' | 'removed' | 'modified' | 'unchanged' | 'custom';
/** keys identify a source line across edits: `a<n>` After line, `b<n>` Before line, `e<i>` edited text, `c<i>` custom card line. */
export type BoardLine = { keys: string[]; text: string; kind: DiffLine['kind']; number?: number };
/** A style on part of a code line; without `kind` it is a highlighter mark. Bold and italic have no colour. */
export type MarkKind = 'highlight' | 'underline' | 'bold' | 'italic';
export type Highlight = { id: string; keys: string[]; start: number; end: number; color: string; kind?: MarkKind };
/** `hidden` folds the whole group, header included, into a thin seam; it wins over `collapsed`. */
export type Toggle = { id: string; startKeys: string[]; endKeys: string[]; title: string; color: string; collapsed: boolean; hidden?: boolean };
export type ResolvedToggle = { toggle: Toggle; start: number; end: number; depth: number };
/** A body row is a toggle header, a code line, or a placeholder for hidden lines; lines of a collapsed toggle have no row of their own. */
export type Row = { kind: 'toggle'; toggle: ResolvedToggle } | { kind: 'seam'; toggle: ResolvedToggle } | { kind: 'line'; index: number } | { kind: 'hidden'; keys: string[]; count: number; at: number };
export type CardFields = { className: string; title: string; file: string; language: string };
export type BoardCard = CardFields & {
  id: string; custom: boolean; original: CardFields; role: 'flow' | 'context' | 'custom'; symbolKind: 'method' | 'type'; change: MethodChange | 'custom'; roleReason?: string; color?: string; border?: 'solid' | 'dashed';
  /** Lines shown on this side (hidden ones removed) and every line before hiding, used for copies. */
  lines: BoardLine[]; allLines: BoardLine[]; edit?: CardEdit;
  hiddenCount: number; edited: boolean; status?: string; width: number; lane: number; layoutLines: BoardLine[];
  highlights: Array<Highlight & { index: number }>; toggles: ResolvedToggle[]; rows: Row[]; lineRow: number[]; rowTop: number[]; bodyH: number;
};
export type BoardEdge = { id: string; from: string; to: string; anchorKeys: string[]; anchorText: string; category: EdgeCategory; toPort?: ImagePort; kind: 'call' | 'reference' | 'inherits' | 'owns'; dashed: boolean; custom: boolean; color?: string };
/** The user's look for one arrow (analysis or own): a colour and solid/dashed; unset keeps the arrow's own style. */
export type EdgeStyle = { color?: string; dashed?: boolean };
export type BoardNote = { id: string; text: string; fromReport: boolean; cardId?: string; anchorKeys: string[]; w?: number; color?: string };
export type BoardFrame = Rect & { id: string; title: string; color?: string; custom: boolean; summary?: string; limitations?: string[] };

export type CustomCard = { id: string; title: string; className: string; file: string; language: string; code: string; x: number; y: number };
export type ImagePort = { side: 'n' | 'e' | 's' | 'w'; offset: number };
/** A drawn arrow always starts at a code line and takes its card's colour unless the arrow has its own. It ends at a method's title, or at `toPort` on the edge of a picture or a note. */
export type CustomEdge = { id: string; from: string; fromKeys: string[]; fromText: string; to: string; toPort?: ImagePort };
export type UserNote = { id: string; x: number; y: number; text: string; w?: number; color?: string };
export type CustomFrame = Rect & { id: string; title: string; color?: string };
export type FrameOverride = Partial<Rect> & { title?: string; color?: string; hidden?: boolean };
/** Image pixels stored as base64 text inside the board file, keyed by a content hash so one image is stored once however often it is placed. */
export type ImageAsset = { mime: string; w: number; h: number; data: string };
/** One placement of an asset on the board; `w`/`h` is the displayed size. */
export type BoardImage = Rect & { id: string; assetId: string };
/** `color` tints only the card border and the class name. */
export type CardEdit = { border?: 'solid' | 'dashed'; tags?: string[]; hidden?: string[]; text?: Partial<Record<Side, string>>; className?: string; title?: string; file?: string; language?: string; color?: string; highlights?: Highlight[]; toggles?: Toggle[] };
/** Everything the user did on a board. It is saved inside the board file next to the analysis and never changes the analysis. */
export type Canvas = { positions: Record<string, Pos>; edits: Record<string, CardEdit>; notes: UserNote[]; noteOverrides: Record<string, { text?: string; hidden?: boolean; w?: number; color?: string }>; customCards: CustomCard[]; customEdges: CustomEdge[]; frames: Record<string, FrameOverride>; customFrames: CustomFrame[]; images: BoardImage[]; assets: Record<string, ImageAsset>; deleted: string[]; edgeStyles: Record<string, EdgeStyle> };

export const HEADER_H = 64, LINE_H = 20, BODY_PAD = 8, GUTTER_W = 62, CARD_PAD_R = 30, MIN_CARD_W = 300, LANE_STEP = 13, SEAM_H = 10;
export const FRAME_PAD = 56, FRAME_GAP = 200, NOTE_W = 220, LIMIT_LINE_H = 20, LIMIT_CHAR_W = 7.4;
/** Height of a frame's limitations block (heading and items) inside a frame of width `w`. */
export const limitsHeight = (limitations: string[], w: number) => limitations.length ? 30 + limitations.reduce((sum, item) => sum + Math.max(1, Math.ceil(item.length * LIMIT_CHAR_W / Math.max(200, w - FRAME_PAD * 2 - 24))) * LIMIT_LINE_H, 0) : 0;

export const emptyCanvas = (): Canvas => ({ positions: {}, edits: {}, notes: [], noteOverrides: {}, customCards: [], customEdges: [], frames: {}, customFrames: [], images: [], assets: {}, deleted: [], edgeStyles: {} });
export const MIN_IMAGE = 24;
const ASSET_MIMES = new Set(['image/webp', 'image/png', 'image/jpeg', 'image/gif']);
/** Drops assets no image uses any more, so deleted pictures do not stay in the board file. */
export const pruneAssets = (canvas: Canvas): Canvas => {
  const used = new Set(canvas.images.map(image => image.assetId));
  return Object.keys(canvas.assets).every(id => used.has(id)) ? canvas : { ...canvas, assets: Object.fromEntries(Object.entries(canvas.assets).filter(([id]) => used.has(id))) };
};

const str = (value: unknown, max = 200_000) => typeof value === 'string' ? value.slice(0, max) : '';
const num = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : 0;
const arr = (value: unknown) => Array.isArray(value) ? value.slice(0, 2000) : [];
const rec = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const safeKey = (key: string) => key !== '__proto__' && key !== 'constructor' && key !== 'prototype';
const entries = (value: unknown) => Object.entries(rec(value)).filter(([key]) => safeKey(key));
const optional = <K extends string>(item: Record<string, unknown>, key: K, max = 40) => typeof item[key] === 'string' ? { [key]: str(item[key], max) } as Record<K, string> : {};
const optionalNum = <K extends string>(item: Record<string, unknown>, key: K) => typeof item[key] === 'number' ? { [key]: num(item[key]) } as Record<K, number> : {};

/** Accepts only the known canvas shape; anything else in a board file is dropped rather than trusted. */
const port = (v: unknown): ImagePort | undefined => { const p = rec(v); return ['n','e','s','w'].includes(String(p.side)) ? { side: p.side as ImagePort['side'], offset: Math.min(1, Math.max(0, num(p.offset))) } : undefined; };
export function sanitizeCanvas(value: unknown): Canvas {
  const b = rec(value), canvas = emptyCanvas();
  for (const [id, p] of entries(b.positions)) canvas.positions[id] = { x: num(rec(p).x), y: num(rec(p).y) };
  for (const [id, e] of entries(b.edits)) {
    const edit = rec(e), text = rec(edit.text);
    const keys = (v: unknown) => arr(v).map(k => str(k, 40)).filter(Boolean);
    canvas.edits[id] = { ...(edit.border === 'solid' || edit.border === 'dashed' ? { border: edit.border } : {}), ...(Array.isArray(edit.tags) ? { tags: arr(edit.tags).slice(0, 20).map(tag => str(tag, 40).trim()).filter(Boolean) } : {}), hidden: keys(edit.hidden), text: Object.fromEntries((['before', 'after'] as const).filter(s => typeof text[s] === 'string').map(s => [s, str(text[s])])),
      ...Object.fromEntries((['className', 'title', 'file', 'language'] as const).filter(k => typeof edit[k] === 'string').map(k => [k, str(edit[k], 500)])), ...optional(edit, 'color'),
      highlights: arr(edit.highlights).map(h => { const x = rec(h); return { id: str(x.id, 80) || newId('hl'), keys: keys(x.keys), start: num(x.start), end: num(x.end), color: str(x.color, 40), ...(['underline', 'bold', 'italic'].includes(String(x.kind)) ? { kind: x.kind as MarkKind } : {}) }; }),
      toggles: arr(edit.toggles).map(g => { const x = rec(g); return { id: str(x.id, 80) || newId('tg'), startKeys: keys(x.startKeys), endKeys: keys(x.endKeys), title: str(x.title, 300), color: str(x.color, 40), collapsed: x.collapsed === true, ...(x.hidden === true ? { hidden: true } : {}) }; }) };
  }
  canvas.notes = arr(b.notes).map(n => { const note = rec(n); return { id: str(note.id, 80) || newId('note'), x: num(note.x), y: num(note.y), text: str(note.text, 5000), ...optionalNum(note, 'w'), ...optional(note, 'color') }; });
  for (const [id, o] of entries(b.noteOverrides)) { const item = rec(o); canvas.noteOverrides[id] = { ...optional(item, 'text', 5000), hidden: item.hidden === true, ...optionalNum(item, 'w'), ...optional(item, 'color') }; }
  canvas.customCards = arr(b.customCards).map(c => { const card = rec(c); return { id: str(card.id, 80) || newId('card'), title: str(card.title, 300), className: str(card.className, 300), file: str(card.file, 500), language: str(card.language, 40) || 'cpp', code: str(card.code), x: num(card.x), y: num(card.y) }; });
  canvas.customEdges = arr(b.customEdges).filter(e => !rec(e).fromPort).map(e => { const edge = rec(e); return { id: str(edge.id, 80) || newId('edge'), from: str(edge.from, 160), fromKeys: arr(edge.fromKeys).map(k => str(k, 40)), fromText: str(edge.fromText, 2000), to: str(edge.to, 160), ...(port(edge.toPort) ? { toPort: port(edge.toPort) } : {}) }; });
  for (const [id, f] of entries(b.frames)) { const item = rec(f); canvas.frames[id] = { ...optionalNum(item, 'x'), ...optionalNum(item, 'y'), ...optionalNum(item, 'w'), ...optionalNum(item, 'h'), ...optional(item, 'title', 300), ...optional(item, 'color'), ...(item.hidden === true ? { hidden: true } : {}) }; }
  canvas.customFrames = arr(b.customFrames).map(f => { const frame = rec(f); return { id: str(frame.id, 80) || newId('frame'), title: str(frame.title, 300), x: num(frame.x), y: num(frame.y), w: Math.max(120, num(frame.w)), h: Math.max(80, num(frame.h)), ...optional(frame, 'color') }; });
  for (const [id, a] of entries(b.assets)) {
    const asset = rec(a), data = str(asset.data, 40_000_000);
    if (ASSET_MIMES.has(str(asset.mime, 40)) && /^[A-Za-z0-9+/]+={0,2}$/.test(data)) canvas.assets[id] = { mime: str(asset.mime, 40), w: Math.max(1, num(asset.w)), h: Math.max(1, num(asset.h)), data };
  }
  canvas.images = arr(b.images).map(i => { const image = rec(i); return { id: str(image.id, 80) || newId('pic'), assetId: str(image.assetId, 80), x: num(image.x), y: num(image.y), w: Math.max(MIN_IMAGE, num(image.w)), h: Math.max(MIN_IMAGE, num(image.h)) }; }).filter(image => canvas.assets[image.assetId]);
  canvas.deleted = [...new Set(arr(b.deleted).map(id => str(id, 160)).filter(Boolean))];
  for (const [id, st] of entries(b.edgeStyles)) { const style = rec(st); canvas.edgeStyles[id] = { ...optional(style, 'color'), ...(typeof style.dashed === 'boolean' ? { dashed: style.dashed } : {}) }; }
  return pruneAssets(canvas);
}

/**
 * Migration of a pre-2.0 board overlay (one entry per old board) into a single canvas. IDs were unique across old boards, so
 * edits, notes, cards and arrows merge as they are; positions are kept only for a single old board because each old board had its own origin.
 */
export function canvasFromOverlay(value: unknown): Canvas {
  const boards = entries(rec(value).boards).map(([, board]) => sanitizeCanvas(board));
  const canvas = emptyCanvas();
  for (const board of boards) {
    Object.assign(canvas.edits, board.edits); Object.assign(canvas.noteOverrides, board.noteOverrides);
    canvas.notes.push(...board.notes); canvas.customCards.push(...board.customCards); canvas.customEdges.push(...board.customEdges);
    if (boards.length === 1) Object.assign(canvas.positions, board.positions);
  }
  return canvas;
}

/** Toggle colours for the named tones an analysis may give a section. */
export const TONE_COLORS: Record<string, string> = { gray: '#8b9bb0', violet: '#a58cf5', blue: '#62c3f0', green: '#5fd49a', yellow: '#eec287', pink: '#f19a9f' };
/** Default card colours, one per class in the order classes first appear, so the owner of each step is visible at a glance. */
export const CLASS_COLORS = ['#62c3f0', '#eec287', '#ff8fb1', '#7fd7c4', '#ffa95c', '#aec1d3'];
export function classColors(analysis: CodeLensAnalysis): Map<string, string> {
  const out = new Map<string, string>();
  for (const card of analysis.views.codeMap?.cards ?? []) if (!out.has(card.className)) out.set(card.className, CLASS_COLORS[out.size % CLASS_COLORS.length]);
  return out;
}
/** `ns::Class::Method(args)` → `Class::Method(args)`, `Ns.Class.Method()` → `Class.Method()`: the card heading keeps the owner and the method only. */
export function shortTitle(name: string) {
  const paren = name.indexOf('('), head = paren >= 0 ? name.slice(0, paren) : name, tail = paren >= 0 ? name.slice(paren) : '';
  const sep = head.includes('::') ? '::' : '.', parts = head.split(sep);
  return parts.length > 2 ? parts.slice(-2).join(sep) + tail : name;
}
/** Sections of the analysis as the toggle lists each card starts with; the user's own toggle lists replace them once edited. */
export function sectionToggles(analysis: CodeLensAnalysis): Map<string, Toggle[]> {
  const refs = new Map(analysis.shared.sourceRefs.map(ref => [ref.id, ref])), out = new Map<string, Toggle[]>();
  const key = (refId: string) => { const ref = refs.get(refId); return ref ? [`${ref.side === 'before' ? 'b' : 'a'}${ref.startLine}`] : []; };
  for (const section of analysis.views.codeMap?.sections ?? []) {
    const startKeys = [...(section.after ? key(section.after.startRef) : []), ...(section.before ? key(section.before.startRef) : [])];
    const endKeys = [...(section.after ? key(section.after.endRef) : []), ...(section.before ? key(section.before.endRef) : [])];
    if (!startKeys.length || !endKeys.length) continue;
    out.set(section.cardId, [...(out.get(section.cardId) ?? []), { id: section.id, startKeys, endKeys, title: section.title, color: section.color ? TONE_COLORS[section.color] : '', collapsed: section.collapsed }]);
  }
  return out;
}

const expand = (text: string) => text.replace(/\t/g, '    ');
const splitLines = (text: string) => text.replace(/\r\n/g, '\n').split('\n').map(expand);
const keyedDiff = (lines: DiffLine[]): BoardLine[] => lines.map(line => ({ text: expand(line.text), kind: line.kind, number: line.newNumber ?? line.oldNumber, keys: [line.newNumber !== undefined ? `a${line.newNumber}` : '', line.oldNumber !== undefined ? `b${line.oldNumber}` : ''].filter(Boolean) }));
const plain = (text: string, start: number, prefix: string): BoardLine[] => splitLines(text).map((line, i) => ({ text: line, kind: 'context', number: start + i, keys: [`${prefix}${start + i}`] }));

export const cardWidth = (lines: string[], charW: number) => Math.max(MIN_CARD_W, Math.ceil(GUTTER_W + CARD_PAD_R + Math.max(0, ...lines.map(line => line.length)) * charW));
export const cardHeight = (rowCount: number) => HEADER_H + BODY_PAD * 2 + Math.max(1, rowCount) * LINE_H;
export const cardBoxHeight = (card: { bodyH: number }) => HEADER_H + BODY_PAD * 2 + Math.max(LINE_H, card.bodyH);
/** Vertical centre of the row showing a line, relative to the card top; a line inside a folded toggle maps to its header or seam. */
export const lineCenter = (card: { rows: Row[]; lineRow: number[]; rowTop: number[] }, index: number) => { const r = card.lineRow[index] ?? 0; return HEADER_H + BODY_PAD + (card.rowTop[r] ?? 0) + (card.rows[r]?.kind === 'seam' ? SEAM_H : LINE_H) / 2; };

/** Index of the displayed line an arrow starts from: by stable key first, then by the original text when the card was edited. */
export function anchorIndex(lines: BoardLine[], keys: string[], text: string) {
  const byKey = lines.findIndex(line => line.keys.some(key => keys.includes(key)));
  if (byKey >= 0) return byKey;
  const needle = text.trim();
  return needle ? lines.findIndex(line => line.text.trim() === needle) : -1;
}

const hasKey = (line: BoardLine, keys: string[]) => line.keys.some(key => keys.includes(key));

type Gap = { keys: string[]; count: number };
/** Splits lines into visible ones and, for each gap before a visible line (and after the last), the keys of the hidden lines there. */
function hide(lines: BoardLine[], hiddenKeys: string[] | undefined) {
  const hidden = new Set(hiddenKeys ?? []), visible: BoardLine[] = [], gaps: Gap[] = [{ keys: [], count: 0 }];
  for (const line of lines) {
    if (line.keys.some(key => hidden.has(key))) { const gap = gaps[gaps.length - 1]; gap.keys.push(...line.keys); gap.count++; }
    else { visible.push(line); gaps.push({ keys: [], count: 0 }); }
  }
  return { visible, gaps, hiddenCount: lines.length - visible.length };
}

/** Resolves the user's highlights, toggle groups and hidden-line placeholders onto the displayed lines and derives body rows; crossing toggles are dropped. */
function decorate(lines: BoardLine[], gaps: Gap[], edit: CardEdit | undefined, width: number, charW: number) {
  const highlights = (edit?.highlights ?? []).map(h => ({ ...h, index: lines.findIndex(line => hasKey(line, h.keys)) })).filter(h => h.index >= 0);
  // Keys are tried in order and the first that is on screen wins: a section lists its After line before its Before line, so the
  // changes view folds the new code and leaves the removed old lines outside rather than spanning everything in between.
  const first = (keys: string[]) => { for (const key of keys) { const i = lines.findIndex(line => line.keys.includes(key)); if (i >= 0) return i; } return -1; };
  const last = (keys: string[]) => { for (const key of keys) { let end = -1; lines.forEach((line, i) => { if (line.keys.includes(key)) end = i; }); if (end >= 0) return end; } return -1; };
  const found = (edit?.toggles ?? []).map(toggle => ({ toggle, start: first(toggle.startKeys), end: last(toggle.endKeys), depth: 0 }))
    .filter(t => t.start >= 0 && t.end >= t.start).sort((a, b) => a.start - b.start || b.end - a.end);
  const toggles: ResolvedToggle[] = [];
  for (const t of found) {
    if (toggles.some(k => (t.start > k.start && t.start <= k.end && t.end > k.end) || (t.start === k.start && t.end === k.end))) continue;
    t.depth = toggles.filter(k => k.start <= t.start && k.end >= t.end).length;
    toggles.push(t);
  }
  const rows: Row[] = [], lineRow = new Array<number>(lines.length).fill(0), headerRow = new Map<ResolvedToggle, number>();
  // A hidden toggle folds like a collapsed one, but into a thin seam row instead of its header.
  const folded = (c: ResolvedToggle) => c.toggle.collapsed || !!c.toggle.hidden;
  const collapsedAt = (i: number) => toggles.filter(c => folded(c) && c.start <= i && c.end >= i).sort((a, b) => a.depth - b.depth)[0];
  // A run of hidden lines leaves a one-row placeholder that brings them back, unless the run sits inside a collapsed toggle.
  const placeholder = (i: number) => { const gap = gaps[i]; if (gap?.count && !(i > 0 && i < lines.length && collapsedAt(i - 1) && collapsedAt(i - 1) === collapsedAt(i))) rows.push({ kind: 'hidden', keys: gap.keys, count: gap.count, at: i }); };
  for (let i = 0; i < lines.length; i++) {
    placeholder(i);
    for (const t of toggles.filter(t => t.start === i)) {
      const owner = toggles.find(c => c !== t && folded(c) && c.depth < t.depth && c.start <= t.start && c.end >= t.end);
      if (!owner) { headerRow.set(t, rows.length); rows.push({ kind: t.toggle.hidden ? 'seam' : 'toggle', toggle: t }); }
    }
    const collapsed = collapsedAt(i);
    if (collapsed) { lineRow[i] = headerRow.get(collapsed) ?? 0; continue; }
    lineRow[i] = rows.length; rows.push({ kind: 'line', index: i });
  }
  placeholder(lines.length);
  const rowTop: number[] = [];
  let bodyH = 0;
  for (const row of rows) { rowTop.push(bodyH); bodyH += row.kind === 'seam' ? SEAM_H : LINE_H; }
  const lane = toggles.length ? (Math.max(...toggles.map(t => t.depth)) + 1) * LANE_STEP + 4 : 0;
  const titleWidth = Math.max(0, ...toggles.map(t => (t.toggle.title.length + 8) * charW + t.depth * LANE_STEP + GUTTER_W));
  return { highlights, toggles, rows, lineRow, rowTop, bodyH, lane, width: Math.max(width + lane, titleWidth) };
}

type Analysis = CodeLensAnalysis;
type Status = (status: string) => string;
type SourceSides = { lines: { before: BoardLine[] | null; after: BoardLine[] | null; diff: BoardLine[] | null }; status: { before: string | undefined; after: string | undefined }; absent: { before: boolean; after: boolean }; layoutLines: BoardLine[]; original: CardFields; widthText: string[] };

/** Per-card source facts derived once per analysis: plain lines of both sides and their diff. */
function sourcesOf(analysis: Analysis) {
  const s = analysis.shared, out = new Map<string, SourceSides>();
  const blobText = (versionId: string | null) => { const version = s.methodVersions.find(item => item.id === versionId); return { version, text: s.sourceBlobs.find(item => item.id === version?.sourceBlobId)?.sourceText ?? null }; };
  for (const card of analysis.views.codeMap?.cards ?? []) {
    const method = s.methods.find(item => item.id === card.symbolId);
    const file = s.files.find(item => item.fileId === method?.implementationFileId);
    const before = blobText(method?.oldVersionId ?? null), after = blobText(method?.newVersionId ?? null);
    // A side is comparable only when captured or recorded absent; an uncaptured side is never drawn as added or removed.
    const comparable = (v: typeof before) => v.text !== null || v.version?.sourceStatus === 'absent';
    const diff = comparable(before) && comparable(after) ? keyedDiff(unifiedDiff(before.text, after.text, before.version?.range?.startLine, after.version?.range?.startLine)) : null;
    const side = (v: typeof before, prefix: string) => v.text !== null ? plain(v.text, v.version?.range?.startLine ?? 1, prefix) : null;
    const layoutLines = diff ?? plain(after.text ?? before.text ?? '', 1, 'a');
    out.set(card.id, { lines: { before: side(before, 'b'), after: side(after, 'a'), diff }, status: { before: before.version?.sourceStatus, after: after.version?.sourceStatus }, absent: { before: before.version?.sourceStatus === 'absent', after: after.version?.sourceStatus === 'absent' }, layoutLines,
      original: { className: card.className, title: method ? shortTitle(method.qualifiedName) : card.symbolId, file: file?.relativePath ?? '', language: file?.language ?? 'plain' }, widthText: [...layoutLines.map(line => line.text), `${method?.qualifiedName ?? ''}  ${file?.displayName ?? ''}`, card.className] });
  }
  return out;
}

/**
 * Builds the cards, arrows and notes of one side of the board. All source facts come from the analysis; only the user's canvas is applied on top.
 * Cards are cached: a card is rebuilt only when its own inputs change, so moving one card or the camera does not rebuild (or re-render) the others.
 */
export function createBoardBuilder(analysis: Analysis) {
  const sources = sourcesOf(analysis), map = analysis.views.codeMap, s = analysis.shared, colors = classColors(analysis), sections = sectionToggles(analysis);
  const cardById = new Map(map?.cards.map(card => [card.id, card]) ?? []);
  const cache = new Map<string, { deps: unknown[]; card: BoardCard | null }>();
  const memo = (id: string, deps: unknown[], make: () => BoardCard | null) => {
    const hit = cache.get(id);
    if (hit && hit.deps.length === deps.length && hit.deps.every((dep, i) => dep === deps[i])) return hit.card;
    const card = make(); cache.set(id, { deps, card }); return card;
  };
  const refLine = new Map<string, { keys: string[]; text: string }>();
  for (const ref of s.sourceRefs) {
    const sideLines = ref.symbolId ? sources.get(map?.cards.find(card => card.symbolId === ref.symbolId)?.id ?? '')?.lines[ref.side] : null;
    refLine.set(ref.id, { keys: [`${ref.side === 'before' ? 'b' : 'a'}${ref.startLine}`], text: sideLines?.find(line => line.number === ref.startLine)?.text ?? '' });
  }
  const finish = (base: Omit<BoardCard, 'lines' | 'hiddenCount' | 'highlights' | 'toggles' | 'rows' | 'lineRow' | 'rowTop' | 'bodyH' | 'lane' | 'width'>, all: BoardLine[], edit: CardEdit | undefined, widthText: string[], charW: number): BoardCard => {
    const { visible, gaps, hiddenCount } = hide(all, edit?.hidden);
    return { ...base, lines: visible, hiddenCount, ...decorate(visible, gaps, edit, cardWidth(widthText, charW), charW) };
  };

  return function build(side: Side, showChanges: boolean, canvas: Canvas, charW: number, statusLabel: Status) {
    const cards: BoardCard[] = [], edges: BoardEdge[] = [], notes: BoardNote[] = [];
    // Analysis cards and arrows the user deleted stay in the analysis and are only left out here, so undo or Reset brings them back.
    const deleted = new Set(canvas.deleted);
    const styled = (edge: BoardEdge): BoardEdge => { const style = canvas.edgeStyles[edge.id]; return style ? { ...edge, ...(style.color ? { color: style.color } : {}), ...(style.dashed !== undefined ? { dashed: style.dashed } : {}) } : edge; };
    for (const card of map?.cards ?? []) {
      if (deleted.has(card.id)) continue;
      const src = sources.get(card.id)!, own = canvas.edits[card.id], preset = sections.get(card.id);
      // The analysis sections are the card's toggle lists until the user changes them; `edit` carries them so copies keep them too.
      const edit: CardEdit | undefined = preset && !own?.toggles ? { ...own, toggles: preset } : own;
      const built = memo(card.id, [side, showChanges, own, charW, statusLabel], () => {
        if (src.absent[side] && !(side === 'after' && showChanges && src.lines.before)) return null;
        const override = edit?.text?.[side];
        const all = override !== undefined ? splitLines(override).map((text, i) => ({ text, kind: 'context' as const, keys: [`e${i}`] })) : (side === 'after' && showChanges && src.lines.diff) || src.lines[side] || [];
        const fields: CardFields = { className: edit?.className ?? src.original.className, title: edit?.title ?? src.original.title, file: edit?.file ?? src.original.file, language: edit?.language ?? src.original.language };
        const fieldsEdited = (Object.keys(fields) as Array<keyof CardFields>).some(key => fields[key] !== src.original[key]);
        return finish({ id: card.id, custom: false, ...fields, original: src.original, role: card.role, symbolKind: card.symbolKind, change: card.methodChange, roleReason: card.roleReason, color: edit?.color !== undefined ? edit.color || undefined : colors.get(card.className), border: edit?.border, allLines: all, edit,
          edited: override !== undefined || (edit?.hidden?.length ?? 0) > 0 || fieldsEdited, status: !src.lines[side] && override === undefined ? statusLabel(src.status[side] ?? 'unknown') : undefined, layoutLines: src.layoutLines },
          all, edit, [...src.widthText, ...all.map(line => line.text), `${fields.title}  ${fields.file}`, fields.className], charW);
      });
      if (built) cards.push(built);
    }
    for (const custom of canvas.customCards) {
      const edit = canvas.edits[custom.id];
      const built = memo(custom.id, [custom.code, custom.className, custom.title, custom.file, custom.language, edit, charW], () => {
        const all = splitLines(custom.code).map((text, i) => ({ text, kind: 'context' as const, number: i + 1, keys: [`c${i}`] }));
        const fields: CardFields = { className: custom.className, title: custom.title, file: custom.file, language: custom.language };
        return finish({ id: custom.id, custom: true, ...fields, original: fields, role: 'custom', symbolKind: 'method', change: 'custom', color: edit?.color || undefined, border: edit?.border, allLines: all, edit, edited: (edit?.hidden?.length ?? 0) > 0, layoutLines: all },
          all, edit, [...all.map(line => line.text), `${custom.title}  ${custom.file}`, custom.className], charW);
      });
      if (built) cards.push(built);
    }
    const present = new Set(cards.map(card => card.id));
    for (const edge of map?.edges ?? []) {
      if (edge.side !== side || deleted.has(edge.id) || !present.has(edge.fromCardId) || !present.has(edge.toCardId)) continue;
      const line = refLine.get(edge.callsiteRef), callee = cardById.get(edge.toCardId);
      const category: EdgeCategory = side === 'before' ? 'unchanged' : callee?.methodChange === 'added' ? 'newMethod' : edge.changeKind === 'added' ? 'newCall' : edge.changeKind;
      edges.push(styled({ id: edge.id, from: edge.fromCardId, to: edge.toCardId, anchorKeys: line?.keys ?? [], anchorText: line?.text ?? '', category, kind: edge.kind, dashed: edge.kind === 'reference' || edge.epistemicStatus !== 'source_resolved' || (edge.kind === 'call' && callee?.role === 'context'), custom: false }));
    }
    for (const edge of canvas.customEdges) if (present.has(edge.from) && (present.has(edge.to) || !!edge.toPort || canvas.images.some(i => i.id === edge.to))) edges.push(styled({ id: edge.id, from: edge.from, to: edge.to, anchorKeys: edge.fromKeys, anchorText: edge.fromText, toPort: edge.toPort, color: canvas.edits[edge.from]?.color || undefined, category: 'custom', kind: 'call', dashed: false, custom: true }));
    for (const note of map?.notes ?? []) {
      const override = canvas.noteOverrides[note.id];
      if (override?.hidden || !present.has(note.cardId)) continue;
      notes.push({ id: note.id, text: override?.text ?? note.text, fromReport: true, cardId: note.cardId, anchorKeys: note.anchorRef ? refLine.get(note.anchorRef)?.keys ?? [] : [], w: override?.w, color: override?.color ?? note.color });
    }
    for (const note of canvas.notes) notes.push({ id: note.id, text: note.text, fromReport: false, anchorKeys: [], w: note.w, color: note.color });
    return { cards, edges, notes };
  };
}
export type BoardBuilder = ReturnType<typeof createBoardBuilder>;

/** A copy of a card as a plain user card: its code without diff-removed lines, with colour, hidden lines, highlights and toggles re-keyed to the copy. */
export function copyOfCard(card: BoardCard): { card: Omit<CustomCard, 'id' | 'x' | 'y'>; edit: CardEdit } {
  const kept = card.allLines.filter(line => line.kind !== 'removed'), rekey = new Map<string, string>();
  kept.forEach((line, n) => { for (const key of line.keys) rekey.set(key, `c${n}`); });
  const mapKeys = (keys: string[]) => [...new Set(keys.map(key => rekey.get(key)).filter((key): key is string => !!key))];
  const edit = card.edit ?? {};
  return {
    card: { className: card.className, title: card.title, file: card.file, language: card.language, code: kept.map(line => line.text).join('\n') },
    edit: { ...(edit.tags ? { tags: edit.tags } : {}), ...(edit.border ? { border: edit.border } : {}), ...(card.color ? { color: card.color } : {}), hidden: mapKeys(edit.hidden ?? []),
      highlights: (edit.highlights ?? []).map(h => ({ ...h, id: newId('hl'), keys: mapKeys(h.keys) })).filter(h => h.keys.length),
      toggles: (edit.toggles ?? []).map(g => ({ ...g, id: newId('tg'), startKeys: mapKeys(g.startKeys), endKeys: mapKeys(g.endKeys) })).filter(g => g.startKeys.length && g.endKeys.length) }
  };
}

const COL_GAP = 170, CARD_GAP = 56, GROUP_GAP = 120;

/**
 * Left-to-right flow layout: columns by call depth from the entry card, cards of one class kept together inside a column,
 * and each callee pulled down towards the line that calls it, so a call chain reads as a staircase. Sizes come from the After-with-changes
 * picture with the analysis sections folded as they start, and are shared by both sides so Before/After do not jump.
 */
export function autoLayout(cards: BoardCard[], links: Array<{ from: string; to: string; offset: number }>, entry: string | null): Record<string, Pos> {
  const nodes = cards.filter(card => !card.custom), byId = new Map(nodes.map(card => [card.id, card]));
  const edges = links.filter(link => link.from !== link.to && byId.has(link.from) && byId.has(link.to)).sort((a, b) => a.offset - b.offset);
  const depth = new Map<string, number>(), order: string[] = [], queue: string[] = [];
  const visit = (id: string, d: number) => { depth.set(id, d); queue.push(id); while (queue.length) { const current = queue.shift()!; order.push(current); for (const edge of edges) if (edge.from === current && !depth.has(edge.to)) { depth.set(edge.to, depth.get(current)! + 1); queue.push(edge.to); } } };
  if (entry && byId.has(entry)) visit(entry, 0);
  for (const node of nodes) if (!depth.has(node.id) && !edges.some(edge => edge.to === node.id)) visit(node.id, 0);
  for (const node of nodes) if (!depth.has(node.id)) visit(node.id, 0);
  const pos: Record<string, Pos> = {};
  let x = 0;
  for (let d = 0; d <= Math.max(0, ...depth.values()); d++) {
    const column = order.filter(id => depth.get(id) === d);
    if (!column.length) continue;
    const desired = new Map(column.map(id => { const incoming = edges.filter(edge => edge.to === id && pos[edge.from]); return [id, incoming.length ? Math.min(...incoming.map(edge => pos[edge.from].y + lineCenter(byId.get(edge.from)!, edge.offset) - LINE_H / 2 - 26)) : 0]; }));
    const groups = new Map<string, string[]>();
    for (const id of column) { const key = byId.get(id)!.className; groups.set(key, [...(groups.get(key) ?? []), id]); }
    const sorted = [...groups.values()].map(group => group.sort((a, b) => desired.get(a)! - desired.get(b)! || order.indexOf(a) - order.indexOf(b))).sort((a, b) => desired.get(a[0])! - desired.get(b[0])!);
    let cursor = -Infinity;
    for (const group of sorted) group.forEach((id, i) => {
      const top = Math.max(desired.get(id)!, cursor + (i === 0 ? GROUP_GAP : CARD_GAP));
      pos[id] = { x, y: top };
      cursor = top + cardBoxHeight(byId.get(id)!);
    });
    x += Math.max(...column.map(id => byId.get(id)!.width)) + COL_GAP;
  }
  return pos;
}

/**
 * Auto positions for the whole board: each analysis frame is laid out on its own (from the After-with-changes picture plus every
 * edge of both sides), then frames are stacked top to bottom with room for their anchored notes; cards outside frames come last.
 */
export function layoutFor(analysis: Analysis, charW: number, statusLabel: Status): { positions: Record<string, Pos>; frames: Record<string, Rect> } {
  const map = analysis.views.codeMap;
  const { cards } = createBoardBuilder(analysis)('after', true, emptyCanvas(), charW, statusLabel);
  const byId = new Map(cards.map(card => [card.id, card]));
  const links = (map?.edges ?? []).map(edge => {
    const ref = analysis.shared.sourceRefs.find(item => item.id === edge.callsiteRef);
    const from = byId.get(edge.fromCardId);
    const offset = ref && from ? anchorIndex(from.lines, [`${ref.side === 'before' ? 'b' : 'a'}${ref.startLine}`], '') : -1;
    return { from: edge.fromCardId, to: edge.toCardId, offset: Math.max(0, offset) };
  });
  // Side frames (extended boards: who owns the logic, what inherits from what) go in a column left of the flow frames.
  const allFrames = (map?.frames ?? []).map(frame => ({ frameId: frame.id as string | null, entry: frame.entryCardId, limitations: frame.limitations, side: frame.placement === 'side' }));
  const groups = [...allFrames.filter(frame => frame.side), ...allFrames.filter(frame => !frame.side), { frameId: null, entry: null, limitations: [] as string[], side: false }];
  const frameOf = new Map(map?.cards.map(card => [card.id, card.frameId]) ?? []), hasNote = new Set((map?.notes ?? []).map(note => note.cardId));
  const positions: Record<string, Pos> = {}, frames: Record<string, Rect> = {};
  let cursorY = 0, sideY = 0;
  const placed: Array<{ group: typeof groups[number]; members: string[]; w: number }> = [];
  for (const group of groups) {
    const members = cards.filter(card => !card.custom && (frameOf.get(card.id) ?? null) === group.frameId);
    if (!members.length) { if (group.frameId) { frames[group.frameId] = { x: 0, y: cursorY, w: 640, h: 360 }; cursorY += 360 + FRAME_GAP; } continue; }
    const ids = new Set(members.map(card => card.id));
    const local = autoLayout(members, links.filter(link => ids.has(link.from) && ids.has(link.to)), group.entry);
    const left = Math.min(...members.map(card => local[card.id].x - (hasNote.has(card.id) ? NOTE_W + 40 : 0)));
    const top = Math.min(...members.map(card => local[card.id].y)), right = Math.max(...members.map(card => local[card.id].x + card.width));
    const bottom = Math.max(...members.map(card => local[card.id].y + cardBoxHeight(card)));
    const baseY = group.side ? sideY : cursorY;
    const dx = FRAME_PAD - left, dy = baseY + FRAME_PAD - top;
    for (const card of members) positions[card.id] = { x: Math.round(local[card.id].x + dx), y: Math.round(local[card.id].y + dy) };
    // The frame's limitations sit under its cards, inside the frame, so the reader sees them without opening the file.
    const w = right - left + FRAME_PAD * 2, h = bottom - top + FRAME_PAD * 2 + limitsHeight(group.limitations, w);
    if (group.frameId) frames[group.frameId] = { x: 0, y: baseY, w: Math.round(w), h: Math.round(h) };
    if (group.side) { sideY += h + FRAME_GAP; placed.push({ group, members: members.map(card => card.id), w }); } else cursorY += h + FRAME_GAP;
  }
  // Shift the side column left of x = 0, right-aligned, so it sits next to the main flow.
  for (const { group, members, w } of placed) {
    const shift = -Math.round(w) - FRAME_GAP;
    if (group.frameId) frames[group.frameId] = { ...frames[group.frameId], x: shift };
    for (const id of members) positions[id] = { ...positions[id], x: positions[id].x + shift };
  }
  return { positions, frames };
}
