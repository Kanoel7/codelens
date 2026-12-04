import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Bold, BoxSelect, ChevronLeft, ChevronRight, ClipboardPaste, EyeOff, Focus, Frame, GitCompareArrows, Highlighter, Info, Italic, LayoutGrid, ListCollapse, Minus, Pencil, Play, Plus, Redo2, RotateCcw, StickyNote, Trash2, Underline, Undo2, X } from 'lucide-react';
import type { CodeLensAnalysis } from '@code-lens/report-schema';
import { useT } from './i18n';
import { resolveLanguage } from './highlight';
import { anchorIndex, BODY_PAD, cardBoxHeight, cardHeight, lineCenter, cardWidth, copyOfCard, createBoardBuilder, emptyCanvas, FRAME_PAD, HEADER_H, layoutFor, limitsHeight, LINE_H, sectionToggles, MIN_IMAGE, newId, NOTE_W, pruneAssets, type BoardCard, type BoardFrame, type BoardNote, type Canvas, type CardEdit, type EdgeStyle, type CustomCard, type FrameOverride, type Highlight, type MarkKind, type ImageAsset, type Pos, type Rect, type Side, type Toggle } from './codeMapModel';
import { boundsOf, centerInside, clamp, intersects, MIN_ZOOM, overlapArea, rectContains, route, screenToWorld, zoomAt, type Camera } from './geometry';
import { useCanvasHistory } from './useCanvasHistory';
import { cardTags, CardView, joinTags, splitTags, type CardActions, type Draft } from './CardView';
import { ColorMenu, CreateMenu, EdgeLayer, edgeColor, EdgeToolbar, FramePicker, FrameView, ImageView, Legend, MARKERS, NoteView, Swatches, TOGGLE_COLORS, type EdgeActions, type EdgeShape, type FrameActions, type ImageActions, type ImageHandle, type NoteActions } from './boardParts';
import { computeReferences, type RefHit } from './references';
import { useRefsMode } from './settings';
import { assetUrl, imageFiles, imageToAsset } from './imageAssets';
import { parsePastedCode, type PastedCode } from './pastedCode';

const MONO = '12px Consolas, "Cascadia Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
/** Cards farther than this (screen px) outside the view are not rendered at all. */
const CULL_MARGIN = 400;
type Drag =
  | { kind: 'pan'; sx: number; sy: number; cam: Camera; button: number }
  | { kind: 'move'; sx: number; sy: number; origins: Record<string, Pos>; moved: boolean; gesture: string; primary: string; noteClick?: string; toggleOff?: string }
  | { kind: 'marquee'; sx: number; sy: number; base: string[] }
  | { kind: 'connect'; from: string; keys: string[]; text: string; start: Pos }
  | { kind: 'resize'; id: string; sx: number; w0: number; gesture: string }
  | { kind: 'frameResize'; id: string; sx: number; sy: number; handle: ImageHandle; rect: Rect; gesture: string }
  | { kind: 'imageResize'; id: string; handle: ImageHandle; sx: number; sy: number; rect: Rect; gesture: string };
type Range = { index: number; start: number; end: number };
type Popup = { kind: 'selection'; x: number; y: number; cardId: string; ranges: Range[] } | { kind: 'line'; x: number; y: number; cardId: string; index: number } | { kind: 'toggle'; x: number; y: number; cardId: string; toggleId: string };
type Clip = { token: string; cards: Array<{ dx: number; dy: number } & ReturnType<typeof copyOfCard>>; notes: Array<{ dx: number; dy: number; text: string; w?: number; color?: string }>; images: Array<{ dx: number; dy: number; w: number; h: number; assetId: string; asset?: ImageAsset }> };
/**
 * An internal copy also goes to the system clipboard as this prefix plus the items as JSON, so a paste works on another
 * board, in another tab or after a reload, and a paste can tell our own items from a copied screenshot.
 */
const CLIP_PREFIX = 'code-lens-clip:';
const readClip = (text: string): Clip | null => {
  if (!text.startsWith(CLIP_PREFIX)) return null;
  try { const value = JSON.parse(text.slice(CLIP_PREFIX.length)) as Clip; return value && Array.isArray(value.cards) && Array.isArray(value.notes) && Array.isArray(value.images) ? value : null; } catch { return null; }
};
/** Grid of the board's background dots; Shift while dragging snaps to it. */
const GRID = 24;
type ContextMenu = { x: number; y: number; at: Pos };

function measureChar() {
  try { const ctx = document.createElement('canvas').getContext('2d'); if (ctx) { ctx.font = MONO; return ctx.measureText('M'.repeat(100)).width / 100; } } catch { /* no canvas */ }
  return 7.2;
}
/** Default toggle range for a single line (UI convenience only): the `{ … }` block opening on this or the next line, else just the line. */
function blockEnd(lines: Array<{ text: string; kind: string }>, from: number) {
  const opener = [from, from + 1].find(i => lines[i] && lines[i].kind !== 'removed' && lines[i].text.includes('{'));
  if (opener === undefined || (opener !== from && lines[from].text.trim().endsWith(';'))) return from;
  let depth = 0;
  for (let i = opener; i < lines.length; i++) {
    if (lines[i].kind === 'removed') continue;
    for (const ch of lines[i].text.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/.*$/g, '')) { if (ch === '{') depth++; else if (ch === '}') depth--; }
    if (depth <= 0) return i;
  }
  return from;
}
/** New size of an image dragged by one handle: corners keep the aspect ratio unless `free`, sides stretch one dimension; the opposite edge stays put. */
function resizeRect(r: Rect, handle: ImageHandle, dx: number, dy: number, free: boolean, minW = MIN_IMAGE, minH = MIN_IMAGE): Rect {
  const left = handle.includes('w'), right = handle.includes('e'), top = handle.includes('n'), bottom = handle.includes('s');
  let w = r.w + (right ? dx : left ? -dx : 0), h = r.h + (bottom ? dy : top ? -dy : 0);
  if ((left || right) && (top || bottom) && !free) { const s = Math.max(MIN_IMAGE / Math.min(r.w, r.h), Math.abs(w / r.w - 1) > Math.abs(h / r.h - 1) ? w / r.w : h / r.h); w = r.w * s; h = r.h * s; }
  w = Math.max(minW, w); h = Math.max(minH, h);
  return { x: Math.round(left ? r.x + r.w - w : r.x), y: Math.round(top ? r.y + r.h - h : r.y), w: Math.round(w), h: Math.round(h) };
}
function nearestPort(r: Rect, p: Pos): import('./codeMapModel').ImagePort {
  const sides = [{side:'n', d:Math.abs(p.y-r.y)}, {side:'s', d:Math.abs(p.y-r.y-r.h)}, {side:'w', d:Math.abs(p.x-r.x)}, {side:'e', d:Math.abs(p.x-r.x-r.w)}];
  const chosen = sides.sort((a,b)=>a.d-b.d)[0].side as 'n'|'s'|'w'|'e';
  return { side: chosen, offset: clamp(chosen === 'n' || chosen === 's' ? (p.x-r.x)/r.w : (p.y-r.y)/r.h, 0, 1) };
}
function portPoint(r: Rect, p: import('./codeMapModel').ImagePort): Pos { return { x: r.x + (p.side === 'w' ? 0 : p.side === 'e' ? r.w : r.w*p.offset), y: r.y + (p.side === 'n' ? 0 : p.side === 's' ? r.h : r.h*p.offset) }; }
const isTyping = (target: EventTarget | null) => !!(target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable]');
/** Function props that keep their identity across renders but always call the latest implementation, so memoized children skip re-renders. */
function useStable<T extends object>(impl: T): T {
  const ref = useRef(impl); ref.current = impl;
  return useMemo(() => Object.fromEntries(Object.keys(impl).map(key => [key, (...args: unknown[]) => (ref.current as Record<string, (...a: unknown[]) => unknown>)[key](...args)])) as T, []);
}

/** Physical key of a shortcut, the same on every keyboard layout (Ctrl+C is KeyC in RU, EN, DE…). */
const isKey = (event: KeyboardEvent, code: string) => event.code === code;

/** A request to center the map on the `index`-th card or frame whose name contains `query`; a new `seq` runs it again. */
export type FocusRequest = { query: string; index: number; seq: number };
export type FocusResult = { total: number; index: number };
type ViewProps = { analysis: CodeLensAnalysis; initialCanvas: Canvas; onCanvasChange: (canvas: Canvas) => void; initialShowChanges?: boolean; focus?: FocusRequest | null; onFocusResult?: (result: FocusResult) => void };
/** One board: mounted per board (keyed by its id), so camera, selection and undo history never leak between boards. */
export function CodeMapView({ analysis, initialCanvas, onCanvasChange, initialShowChanges = true, focus = null, onFocusResult }: ViewProps) {
  const t = useT();
  const history = useCanvasHistory(initialCanvas, onCanvasChange), { canvas } = history;
  // One switch for the change: off shows the code as it was (Before), on shows the new code with added and removed lines marked.
  const [showChanges, setShowChanges] = useState(initialShowChanges), side: Side = showChanges ? 'after' : 'before';
  const [camera, setCamera] = useState<Camera>({ x: 40, y: 40, z: 0.8 }), [stage, setStage] = useState({ w: 1200, h: 800 });
  const [drag, setDrag] = useState<Drag | null>(null), [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const [selected, setSelected] = useState<string[]>([]), [hoverEdge, setHoverEdge] = useState<string | null>(null);
  const [editing, setEditing] = useState<Draft | null>(null), [noteEdit, setNoteEdit] = useState<string | null>(null), [renaming, setRenaming] = useState<string | null>(null), [renamingFrame, setRenamingFrame] = useState<string | null>(null);
  const [popup, setPopup] = useState<Popup | null>(null), [notice, setNotice] = useState(''), [altHeld, setAltHeld] = useState(false);
  const [charW] = useState(measureChar);
  const [contextMenu, setContextMenu] = useState<ContextMenu | null>(null), [noteSizes, setNoteSizes] = useState<Record<string, { w: number; h: number }>>({});
  const refsMode = useRefsMode(), [refsOpen, setRefsOpen] = useState<{ cardId: string; x: number; y: number } | null>(null), [refCurrent, setRefCurrent] = useState<RefHit | null>(null);
  const stageRef = useRef<HTMLDivElement>(null), fittedRef = useRef(false), clipRef = useRef<Clip | null>(null), mouseRef = useRef<{ x: number; y: number } | null>(null), spaceRef = useRef(false), gestureRef = useRef(0);
  const statusLabel = useMemo(() => (status: string) => t.sourceStatus[status] ?? t.sourceUnavailable, [t]);
  const markerLabel = (color: string) => color ? `${t.highlight} ${color}` : t.clearHighlight;
  const colorLabel = (color: string) => color ? `${t.color} ${color}` : t.noColor;
  const update = history.update;
  const updateEdit = (cardId: string, fn: (edit: CardEdit) => CardEdit, group = '') => update(c => ({ ...c, edits: { ...c.edits, [cardId]: fn(c.edits[cardId] ?? {}) } }), group);

  /* Derived board: cached per card in the builder, so a change to one card or the camera does not rebuild the others */
  const builder = useMemo(() => createBoardBuilder(analysis), [analysis]);
  const auto = useMemo(() => layoutFor(analysis, charW, statusLabel), [analysis, charW, statusLabel]);
  const presets = useMemo(() => sectionToggles(analysis), [analysis]);
  /** A card's toggle lists as shown: the user's own, or the analysis sections until the user changes one. */
  const togglesOf = (cardId: string, edit: CardEdit) => edit.toggles ?? presets.get(cardId) ?? [];
  const view = useMemo(() => builder(side, showChanges, canvas, charW, statusLabel), [builder, side, showChanges, canvas, charW, statusLabel]);
  const analysisFrames = useMemo(() => analysis.views.codeMap?.frames ?? [], [analysis]);
  const analysisFrameIds = useMemo(() => new Set(analysisFrames.map(frame => frame.id)), [analysisFrames]);
  /** Cards and arrows of the analysis: deleting one records its ID in `canvas.deleted` instead of touching the analysis. */
  const analysisItemIds = useMemo(() => new Set([...(analysis.views.codeMap?.cards ?? []).map(card => card.id), ...(analysis.views.codeMap?.edges ?? []).map(edge => edge.id)]), [analysis]);
  const frames: BoardFrame[] = useMemo(() => [
    ...analysisFrames.filter(frame => !canvas.frames[frame.id]?.hidden).map(frame => { const o = canvas.frames[frame.id] ?? {}, a = auto.frames[frame.id] ?? { x: 0, y: 0, w: 640, h: 360 }; return { id: frame.id, title: o.title ?? frame.title, color: o.color, custom: false, summary: frame.summary, limitations: frame.limitations, x: o.x ?? a.x, y: o.y ?? a.y, w: o.w ?? a.w, h: o.h ?? a.h }; }),
    ...canvas.customFrames.map(frame => ({ ...frame, custom: true }))
  ], [analysisFrames, canvas.frames, canvas.customFrames, auto]);
  const framesById = new Map(frames.map(frame => [frame.id, frame]));
  const entryIds = useMemo(() => new Set(analysisFrames.map(frame => frame.entryCardId).filter((id): id is string => !!id)), [analysisFrames]);
  const cardsById = new Map(view.cards.map(card => [card.id, card])), notesById = new Map(view.notes.map(note => [note.id, note])), imagesById = new Map(canvas.images.map(image => [image.id, image]));
  const customPos = new Map(canvas.customCards.map(card => [card.id, { x: card.x, y: card.y }]));
  const posOf = (id: string): Pos => canvas.positions[id] ?? customPos.get(id) ?? auto.positions[id] ?? { x: 0, y: 0 };
  const editWidth = (card: BoardCard) => editing?.id === card.id ? Math.max(card.width, 460, cardWidth(editing.code.split('\n').concat(`${editing.fields.title}   ${editing.fields.file}`), charW) + 40) : card.width;
  const rects = new Map<string, Rect>(view.cards.map(card => { const p = posOf(card.id); return [card.id, { x: p.x, y: p.y, w: editWidth(card), h: editing?.id === card.id ? cardHeight(editing.code.split('\n').length) + 8 : cardBoxHeight(card) }]; }));
  const lineY = (card: BoardCard, rect: Rect, index: number) => index < 0 ? rect.y + 26 : rect.y + lineCenter(card, index);
  const notePos = (note: BoardNote): Pos => {
    const user = canvas.notes.find(item => item.id === note.id);
    if (user) return { x: user.x, y: user.y };
    if (canvas.positions[note.id]) return canvas.positions[note.id];
    const card = note.cardId ? cardsById.get(note.cardId) : undefined, rect = note.cardId ? rects.get(note.cardId) : undefined;
    if (!card || !rect) return { x: 0, y: 0 };
    return { x: rect.x - (note.w ?? NOTE_W) - 30, y: lineY(card, rect, anchorIndex(card.lines, note.anchorKeys, '')) - 14 };
  };
  const itemRect = (id: string): Rect | null => { const r = rects.get(id); if (r) return r; const note = notesById.get(id); if (note) { const p = notePos(note), size = noteSizes[id]; return { ...p, w: size?.w ?? note.w ?? NOTE_W, h: size?.h ?? 48 }; } return imagesById.get(id) ?? framesById.get(id) ?? null; };
  const itemPos = (id: string): Pos | null => { const r = itemRect(id); return r && { x: r.x, y: r.y }; };
  /** Like Miro: whatever sits inside a frame moves with it. Membership is geometric, decided when the frame is grabbed. */
  const frameMembers = (frame: Rect & { id: string }) => [
    ...view.cards.filter(card => centerInside(frame, rects.get(card.id)!)).map(card => card.id),
    ...view.notes.filter(note => centerInside(frame, itemRect(note.id)!)).map(note => note.id),
    ...canvas.images.filter(image => centerInside(frame, image)).map(image => image.id),
    ...frames.filter(other => other.id !== frame.id && rectContains(frame, other)).map(other => other.id)
  ];
  const withMembers = (ids: string[]) => { const set = new Set(ids); for (const id of ids) { const frame = framesById.get(id); if (frame) for (const member of frameMembers(frame)) set.add(member); } return [...set]; };
  /** Callsite lines per card as a string ("index:category,…"), so an unchanged set never re-renders a card. */
  const anchors = useMemo(() => {
    const cards = new Map(view.cards.map(card => [card.id, card])), byCard = new Map<string, Map<number, string>>();
    for (const edge of view.edges) {
      const from = cards.get(edge.from); if (!from) continue;
      const index = anchorIndex(from.lines, edge.anchorKeys, edge.anchorText); if (index < 0) continue;
      const m = byCard.get(edge.from) ?? new Map<number, string>(); if (!m.has(index) || edge.category !== 'unchanged' || edge.color) m.set(index, edgeColor(edge)); byCard.set(edge.from, m);
    }
    return new Map([...byCard].map(([id, m]) => [id, [...m].sort((a, b) => a[0] - b[0]).map(([i, c]) => `${i}:${c}`).join(',')]));
  }, [view.edges, view.cards]);

  /* Camera */
  const toWorld = (clientX: number, clientY: number): Pos => { const box = stageRef.current!.getBoundingClientRect(); return screenToWorld(camera, clientX - box.left, clientY - box.top); };
  const viewCenter = () => { const box = stageRef.current!.getBoundingClientRect(); return toWorld(box.left + box.width / 2, box.top + box.height / 2); };
  const fitTo = (area: Rect | null, maxZoom = 1) => {
    const el = stageRef.current; if (!el) return;
    if (!area) { setCamera({ x: 40, y: 40, z: 0.8 }); return; }
    const z = clamp(Math.min((el.clientWidth - 80) / area.w, (el.clientHeight - 90) / area.h), MIN_ZOOM, maxZoom);
    setCamera({ z, x: (el.clientWidth - area.w * z) / 2 - area.x * z, y: Math.max(40, (el.clientHeight - area.h * z) / 2) - area.y * z });
  };
  const fit = () => { const all = [...rects.values(), ...frames, ...canvas.images]; fitTo(all.length ? boundsOf(all) : null); };
  useLayoutEffect(() => { const el = stageRef.current; if (!fittedRef.current && el) { fittedRef.current = true; setStage({ w: el.clientWidth, h: el.clientHeight }); fit(); } });
  const zoomCenter = (factor: number) => setCamera(cam => zoomAt(cam, factor, stage.w / 2, stage.h / 2));
  /* Find: cards first (class, method), then frames; runs after the first fit, and again for every new request */
  const focusSeq = useRef(-1);
  useEffect(() => {
    if (!focus || focus.seq === focusSeq.current || !fittedRef.current) return;
    focusSeq.current = focus.seq;
    const query = focus.query.trim().toLowerCase(); if (!query) return;
    const hits: Array<{ id: string; area: Rect }> = [
      ...view.cards.filter(card => `${card.className} ${card.title} ${card.className}::${card.title}`.toLowerCase().includes(query)).map(card => ({ id: card.id, area: rects.get(card.id)! })),
      ...frames.filter(frame => frame.title.toLowerCase().includes(query)).map(frame => ({ id: frame.id, area: { x: frame.x, y: frame.y - 40, w: frame.w, h: frame.h + 40 } })),
    ].filter(hit => hit.area);
    if (!hits.length) { onFocusResult?.({ total: 0, index: 0 }); return; }
    const index = ((focus.index % hits.length) + hits.length) % hits.length, hit = hits[index];
    fitTo(hit.area, 1); setSelected([hit.id]);
    onFocusResult?.({ total: hits.length, index });
  });
  useEffect(() => {
    const el = stageRef.current; if (!el) return;
    const observer = new ResizeObserver(() => setStage({ w: el.clientWidth, h: el.clientHeight }));
    observer.observe(el);
    const wheel = (event: WheelEvent) => {
      if ((event.target as HTMLElement).closest('.cm-card textarea, .cm-legend, .cm-refs-peek, .cm-refs-pop')) return;
      event.preventDefault(); setPopup(null);
      const box = el.getBoundingClientRect();
      if (event.shiftKey) { setCamera(cam => ({ ...cam, x: cam.x - (event.deltaY || event.deltaX) })); return; }
      setCamera(cam => zoomAt(cam, Math.exp(-event.deltaY * 0.0015), event.clientX - box.left, event.clientY - box.top));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => { el.removeEventListener('wheel', wheel); observer.disconnect(); };
  }, []);
  useEffect(() => {
    if (!popup && !contextMenu && !refsOpen) return;
    const close = (event: PointerEvent) => { const target = event.target as HTMLElement; if (!target.closest('.cm-popup')) { setPopup(null); setContextMenu(null); } if (!target.closest('.cm-refs-pop, .cm-refs-peek, .cm-refs-nav, .cm-refs') && refsMode === 'popover') setRefsOpen(null); };
    document.addEventListener('pointerdown', close, true);
    return () => document.removeEventListener('pointerdown', close, true);
  }, [popup, contextMenu, refsOpen, refsMode]);

  /* Moving, deleting, copying and pasting board items */
  const setPositions = (next: Record<string, Pos>, group = '') => update(c => {
    const positions = { ...c.positions }, frameState = { ...c.frames };
    const own = new Set([...c.customCards.map(card => card.id), ...c.notes.map(note => note.id), ...c.customFrames.map(frame => frame.id), ...c.images.map(image => image.id)]);
    for (const [id, p] of Object.entries(next)) { if (own.has(id)) continue; if (analysisFrameIds.has(id)) { const frame = framesById.get(id); frameState[id] = { ...frameState[id], x: p.x, y: p.y, ...(frame ? { w: frame.w, h: frame.h } : {}) }; } else positions[id] = p; }
    const move = <T extends { id: string; x: number; y: number }>(item: T) => next[item.id] ? { ...item, ...next[item.id] } : item;
    return { ...c, positions, frames: frameState, customCards: c.customCards.map(move), notes: c.notes.map(move), customFrames: c.customFrames.map(move), images: c.images.map(move) };
  }, group);
  const patchFrame = (id: string, patch: FrameOverride, group = '') => update(c => c.customFrames.some(frame => frame.id === id)
    ? { ...c, customFrames: c.customFrames.map(frame => frame.id === id ? { ...frame, ...patch } : frame) }
    : { ...c, frames: { ...c.frames, [id]: { ...c.frames[id], ...patch } } }, group);
  const patchImage = (id: string, patch: Partial<Rect>, group = '') => update(c => ({ ...c, images: c.images.map(image => image.id === id ? { ...image, ...patch } : image) }), group);
  const removeItems = (ids: string[]) => update(c => { const gone = ids.filter(id => analysisItemIds.has(id)); return pruneAssets({ ...removeOwned(c, ids), images: c.images.filter(image => !ids.includes(image.id)), ...(gone.length ? { deleted: [...new Set([...c.deleted, ...gone])] } : {}) }); });
  const styleEdge = (id: string, style: EdgeStyle) => update(c => { const next = { ...c.edgeStyles[id], ...style }; if (!next.color) delete next.color; return { ...c, edgeStyles: { ...c.edgeStyles, [id]: next } }; });
  const removeOwned = (c: Canvas, ids: string[]): Canvas => {
    const set = new Set(ids), reportNotes = ids.filter(id => notesById.get(id)?.fromReport), reportFrames = ids.filter(id => analysisFrameIds.has(id));
    const edits = { ...c.edits }; for (const id of ids) if (c.customCards.some(card => card.id === id)) delete edits[id];
    return { ...c, edits, customCards: c.customCards.filter(card => !set.has(card.id)), customEdges: c.customEdges.filter(edge => !set.has(edge.id) && !set.has(edge.from) && !set.has(edge.to)), notes: c.notes.filter(note => !set.has(note.id)), customFrames: c.customFrames.filter(frame => !set.has(frame.id)),
      noteOverrides: { ...c.noteOverrides, ...Object.fromEntries(reportNotes.map(id => [id, { ...c.noteOverrides[id], hidden: true }])) }, frames: { ...c.frames, ...Object.fromEntries(reportFrames.map(id => [id, { ...c.frames[id], hidden: true }])) } };
  };
  const copySelection = () => {
    const cards = selected.map(id => cardsById.get(id)).filter((card): card is BoardCard => !!card), notes = selected.map(id => notesById.get(id)).filter((note): note is BoardNote => !!note);
    const images = selected.map(id => imagesById.get(id)).filter((image): image is NonNullable<typeof image> => !!image);
    if (!cards.length && !notes.length && !images.length) return false;
    const origins = [...cards.map(card => posOf(card.id)), ...notes.map(notePos), ...images], ox = Math.min(...origins.map(p => p.x)), oy = Math.min(...origins.map(p => p.y));
    clipRef.current = {
      token: newId('clip'),
      images: images.map(image => ({ dx: image.x - ox, dy: image.y - oy, w: image.w, h: image.h, assetId: image.assetId, asset: canvas.assets[image.assetId] })),
      cards: cards.map(card => { const p = posOf(card.id), copy = copyOfCard(card); return { dx: p.x - ox, dy: p.y - oy, ...copy, edit: { ...copy.edit, tags: cardTags(card, entryIds.has(card.id), t).map(tag => tag.label) } }; }),
      notes: notes.map(note => { const p = notePos(note); return { dx: p.x - ox, dy: p.y - oy, text: note.text, w: note.w, color: note.color }; })
    };
    return true;
  };
  const paste = (clip: Clip | null = clipRef.current, at: Pos = mouseRef.current ? toWorld(mouseRef.current.x, mouseRef.current.y) : viewCenter()) => {
    if (!clip) return;
    const cards = clip.cards.map(item => ({ ...item, id: newId('card') })), notes = clip.notes.map(item => ({ ...item, id: newId('note') }));
    // Pictures from another board bring their pixels along; on the same board they reuse the stored asset.
    const newAssets = Object.fromEntries(clip.images.filter(item => !canvas.assets[item.assetId] && item.asset).map(item => [item.assetId, item.asset!]));
    const images = clip.images.filter(item => canvas.assets[item.assetId] || newAssets[item.assetId]).map(item => ({ id: newId('pic'), assetId: item.assetId, x: Math.round(at.x + item.dx), y: Math.round(at.y + item.dy), w: item.w, h: item.h }));
    update(c => ({ ...c, assets: { ...c.assets, ...newAssets }, images: [...c.images, ...images], customCards: [...c.customCards, ...cards.map(item => ({ ...item.card, id: item.id, x: Math.round(at.x + item.dx), y: Math.round(at.y + item.dy) }))], edits: { ...c.edits, ...Object.fromEntries(cards.map(item => [item.id, item.edit])) }, notes: [...c.notes, ...notes.map(item => ({ id: item.id, x: Math.round(at.x + item.dx), y: Math.round(at.y + item.dy), text: item.text, ...(item.w ? { w: item.w } : {}), ...(item.color ? { color: item.color } : {}) }))] }));
    setSelected([...cards.map(item => item.id), ...notes.map(item => item.id), ...images.map(item => item.id)]);
  };
  /** Pasted or dropped pictures: compressed into board assets and placed at `at`, at most 60 % of the view so a big screenshot stays manageable. */
  const insertImages = async (files: File[], at: Pos) => {
    try {
      const placed = await Promise.all(files.map(imageToAsset));
      const maxW = stage.w * 0.6 / camera.z, maxH = stage.h * 0.6 / camera.z;
      const images = placed.map(({ id, asset }, i) => { const s = Math.min(1, maxW / asset.w, maxH / asset.h), w = Math.round(asset.w * s), h = Math.round(asset.h * s); return { id: newId('pic'), assetId: id, x: Math.round(at.x - w / 2 + i * 30), y: Math.round(at.y - h / 2 + i * 30), w, h }; });
      update(c => ({ ...c, assets: { ...c.assets, ...Object.fromEntries(placed.map(item => [item.id, item.asset])) }, images: [...c.images, ...images] }));
      setSelected(images.map(image => image.id));
    } catch (cause) { setNotice(`${t.imageFailed} ${cause instanceof Error ? cause.message : ''}`.trim()); }
  };
  /** A method copied from an IDE becomes an ordinary own card, centred on the cursor. */
  const insertPastedCode = (pasted: PastedCode, at: Pos) => {
    const id = newId('card'), w = cardWidth([...pasted.code.split('\n'), pasted.title, pasted.className], charW);
    const card: CustomCard = { id, className: pasted.className, title: pasted.title, file: '', language: pasted.language ?? defaultLanguage(), code: pasted.code, x: Math.round(at.x - w / 2), y: Math.round(at.y - HEADER_H / 2) };
    update(c => ({ ...c, customCards: [...c.customCards, card] }));
    setSelected([id]);
  };
  const pointerAt = () => mouseRef.current && stageRef.current ? toWorld(mouseRef.current.x, mouseRef.current.y) : viewCenter();
  const undo = () => { if (history.undo()) { setEditing(null); setPopup(null); } };
  const redo = () => { if (history.redo()) { setEditing(null); setPopup(null); } };
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.key === 'Alt') { setAltHeld(true); if (!isTyping(event.target)) event.preventDefault(); }
      if (event.code === 'Space' && !isTyping(event.target)) { spaceRef.current = true; }
      if (isTyping(event.target)) return;
      const mod = event.ctrlKey || event.metaKey;
      if (event.key === 'Escape') { setDrag(null); setSelected([]); setPopup(null); setContextMenu(null); setRefsOpen(null); setRefCurrent(null); }
      else if (mod && isKey(event, 'KeyZ') && !event.shiftKey) { event.preventDefault(); undo(); }
      else if (mod && (isKey(event, 'KeyY') || (isKey(event, 'KeyZ') && event.shiftKey))) { event.preventDefault(); redo(); }
      else if ((event.code === 'Delete' || event.code === 'Backspace') && selected.length) { event.preventDefault(); removeItems(selected); setSelected([]); }
      else if (mod && isKey(event, 'KeyC') && !(window.getSelection()?.toString())) copySelection();
      else if (mod && isKey(event, 'KeyA')) { event.preventDefault(); setSelected([...view.cards.map(card => card.id), ...view.notes.map(note => note.id), ...canvas.images.map(image => image.id), ...frames.map(frame => frame.id)]); }
    };
    const up = (event: KeyboardEvent) => { if (event.code === 'Space') spaceRef.current = false; if (event.key === 'Alt') setAltHeld(false); };
    const blur = () => { setAltHeld(false); spaceRef.current = false; };
    // An internal copy also writes a marker to the system clipboard, so the next paste knows whether it holds our items or a picture copied elsewhere.
    const copy = (event: ClipboardEvent) => { if (isTyping(event.target) || window.getSelection()?.toString() || !selected.length || !copySelection() || !clipRef.current) return; event.clipboardData?.setData('text/plain', CLIP_PREFIX + JSON.stringify(clipRef.current)); event.preventDefault(); };
    const pasteEvent = (event: ClipboardEvent) => {
      if (isTyping(event.target)) return;
      const files = imageFiles(event.clipboardData), text = event.clipboardData?.getData('text/plain') ?? '';
      const clip = readClip(text);
      if (clip) { event.preventDefault(); paste(clip); }
      else if (files.length) { event.preventDefault(); void insertImages(files, pointerAt()); }
      else if (clipRef.current && !text) { event.preventDefault(); paste(); }
      else { const pasted = parsePastedCode(text); if (pasted) { event.preventDefault(); insertPastedCode(pasted, pointerAt()); } }
    };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', blur); window.addEventListener('copy', copy); window.addEventListener('paste', pasteEvent);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur); window.removeEventListener('copy', copy); window.removeEventListener('paste', pasteEvent); };
  });

  /* Inline card editing: every card, imported or own, turns into an editable card in place */
  const startEdit = (card: BoardCard, isNew = false) => {
    if (editing && editing.id !== card.id) commitEdit();
    const code = card.lines.filter(line => line.kind !== 'removed').map(line => line.text).join('\n');
    const tags = joinTags(cardTags(card, entryIds.has(card.id), t));
    setEditing({ id: card.id, fields: { className: card.className, title: card.title, file: card.file, language: resolveLanguage(card.language) }, code, initialCode: code, isNew, tags, initialTags: tags });
    setSelected([card.id]); setPopup(null);
  };
  const commitEdit = () => {
    if (!editing) return;
    const { id, fields, code, initialCode, isNew, tags, initialTags } = editing, card = cardsById.get(id);
    setEditing(null);
    if (!card) return;
    const group = `edit-${id}-${Date.now()}`;
    if (tags !== initialTags) updateEdit(id, edit => ({ ...edit, tags: splitTags(tags) }), group);
    if (card.custom) {
      if (isNew && !code.trim() && !fields.title.trim() && !fields.className.trim()) { removeItems([id]); return; }
      update(c => ({ ...c, customCards: c.customCards.map(item => item.id === id ? { ...item, ...fields, code } : item) }), group);
      return;
    }
    updateEdit(id, edit => {
      const next: CardEdit = { ...edit };
      for (const key of ['className', 'title', 'file', 'language'] as const) { if (fields[key] !== card.original[key] && !(key === 'language' && fields[key] === resolveLanguage(card.original.language))) next[key] = fields[key]; else delete next[key]; }
      if (code !== initialCode) next.text = { ...edit.text, [side]: code };
      return next;
    }, group);
  };
  const cancelEdit = () => { if (editing?.isNew) removeItems([editing.id]); setEditing(null); };
  const restoreCard = (cardId: string) => { setEditing(null); update(c => { const edits = { ...c.edits }; const { color, tags, border } = edits[cardId] ?? {}; delete edits[cardId]; if (color || tags || border) edits[cardId] = { ...(color ? { color } : {}), ...(tags ? { tags } : {}), ...(border ? { border } : {}) }; return { ...c, edits }; }); };
  const defaultLanguage = () => resolveLanguage(analysis.shared.files[0]?.language ?? 'cpp');
  const addCard = (c: Pos = viewCenter()) => {
    const id = newId('card');
    const card: CustomCard = { id, title: '', className: '', file: '', language: defaultLanguage(), code: '', x: Math.round(c.x - 230), y: Math.round(c.y - 120) };
    if (editing) commitEdit();
    update(b => ({ ...b, customCards: [...b.customCards, card] }));
    setEditing({ id, fields: { className: '', title: '', file: '', language: card.language }, code: '', initialCode: '', isNew: true, tags: '', initialTags: '' });
    setSelected([id]);
  };
  const codeKeys = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); cancelEdit(); }
    else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); commitEdit(); }
    else if (event.key === 'Tab' && event.currentTarget instanceof HTMLTextAreaElement && editing) {
      event.preventDefault();
      const el = event.currentTarget, { selectionStart: a, selectionEnd: b } = el;
      setEditing({ ...editing, code: editing.code.slice(0, a) + '    ' + editing.code.slice(b) });
      requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = a + 4; });
    }
  };

  /* Markers, toggle groups and hidden lines (user canvas only) */
  const readSelection = (): Popup | null => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
    const range = selection.getRangeAt(0), body = (range.commonAncestorContainer instanceof Element ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement)?.closest('.cm-body');
    const cardId = body?.closest<HTMLElement>('section[data-card-id]')?.dataset.cardId;
    if (!body || !cardId || !cardsById.has(cardId)) return null;
    const offsetIn = (code: Element, node: Node, offset: number) => {
      if (!code.contains(node)) return code.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING ? 0 : code.textContent?.length ?? 0;
      const r = document.createRange(); r.selectNodeContents(code); r.setEnd(node, offset); return r.toString().length;
    };
    const ranges = [...body.querySelectorAll<HTMLElement>('.cm-line[data-line]')].filter(el => range.intersectsNode(el)).map(el => {
      const code = el.querySelector('code')!, length = code.textContent?.length ?? 0;
      const start = el.contains(range.startContainer) ? offsetIn(code, range.startContainer, range.startOffset) : 0;
      const end = el.contains(range.endContainer) ? offsetIn(code, range.endContainer, range.endOffset) : length;
      return { index: Number(el.dataset.line), start: Math.min(start, end), end: Math.max(start, end) };
    }).filter(item => item.end > item.start || item.index >= 0);
    if (!ranges.length) return null;
    const box = range.getBoundingClientRect();
    return { kind: 'selection', x: box.left + box.width / 2, y: box.top, cardId, ranges };
  };
  /** Replaces marks of `kind` that overlap the ranges; an empty colour only removes them. Other kinds on the same text stay. */
  const writeMarks = (cardId: string, ranges: Range[], kind: MarkKind, color: string, add: boolean) => {
    const card = cardsById.get(cardId); if (!card) return;
    updateEdit(cardId, edit => {
      const keep = (edit.highlights ?? []).filter(h => (h.kind ?? 'highlight') !== kind || !ranges.some(r => card.lines[r.index]?.keys.some(k => h.keys.includes(k)) && h.start < Math.max(r.end, r.start + 1) && h.end > r.start));
      const added: Highlight[] = add ? ranges.filter(r => r.end > r.start).map(r => ({ id: newId('hl'), keys: card.lines[r.index].keys, start: r.start, end: r.end, color, ...(kind === 'highlight' ? {} : { kind }) })) : [];
      return { ...edit, highlights: [...keep, ...added] };
    });
  };
  const applyMark = (cardId: string, ranges: Range[], kind: MarkKind, color: string) => { writeMarks(cardId, ranges, kind, color, !!color); window.getSelection()?.removeAllRanges(); setPopup(null); };
  const applyMarker = (cardId: string, ranges: Range[], color: string) => applyMark(cardId, ranges, 'highlight', color);
  const hasMark = (cardId: string, ranges: Range[], kind: MarkKind) => { const card = cardsById.get(cardId); return !!card && ranges.filter(r => r.end > r.start).every(r => card.highlights.some(h => (h.kind ?? 'highlight') === kind && h.index === r.index && h.start <= r.start && h.end >= r.end)); };
  /** Bold and italic switch on and off, and the bar stays open so both can be applied. */
  const toggleMark = (cardId: string, ranges: Range[], kind: MarkKind) => { writeMarks(cardId, ranges, kind, '', !hasMark(cardId, ranges, kind)); window.getSelection()?.removeAllRanges(); };
  const makeToggle = (cardId: string, from: number, to: number) => {
    const card = cardsById.get(cardId); if (!card) return;
    const toggle: Toggle = { id: newId('tg'), startKeys: card.lines[from].keys, endKeys: card.lines[to].keys, title: '', color: '', collapsed: false };
    const crossing = card.toggles.some(k => (from < k.start && to >= k.start && to < k.end) || (from > k.start && from <= k.end && to > k.end));
    if (crossing) { setNotice(t.toggleOverlap); return; }
    updateEdit(cardId, edit => ({ ...edit, toggles: [...togglesOf(cardId, edit), toggle] }));
    window.getSelection()?.removeAllRanges(); setPopup(null); setRenaming(toggle.id);
  };
  const patchToggle = (cardId: string, id: string, patch: Partial<Toggle> | null) => updateEdit(cardId, edit => ({ ...edit, toggles: patch ? togglesOf(cardId, edit).map(g => g.id === id ? { ...g, ...patch } : g) : togglesOf(cardId, edit).filter(g => g.id !== id) }));
  const hideLine = (cardId: string, index: number) => { const keys = cardsById.get(cardId)?.lines[index]?.keys ?? []; if (keys.length) updateEdit(cardId, edit => ({ ...edit, hidden: [...new Set([...(edit.hidden ?? []), ...keys])] })); setPopup(null); };
  const unhide = (cardId: string, keys: string[]) => { const set = new Set(keys); updateEdit(cardId, edit => ({ ...edit, hidden: (edit.hidden ?? []).filter(key => !set.has(key)) })); };

  /* Notes and frames */
  const addNoteAt = (pos: Pos) => { const id = newId('note'); update(b => ({ ...b, notes: [...b.notes, { id, x: Math.round(pos.x), y: Math.round(pos.y), text: '' }] })); setNoteEdit(id); setSelected([id]); };
  const patchNote = (id: string, patch: { text?: string; w?: number; color?: string }, group = '') => update(b => b.notes.some(note => note.id === id) ? { ...b, notes: b.notes.map(note => note.id === id ? { ...note, ...patch } : note) } : { ...b, noteOverrides: { ...b.noteOverrides, [id]: { ...b.noteOverrides[id], ...patch } } }, group);
  const addFrame = (at?: Pos) => {
    const inner = at ? [] : selected.map(itemRect).filter((r): r is Rect => !!r);
    const c = at ?? viewCenter(), area = inner.length ? boundsOf(inner) : null;
    const rect = area ? { x: area.x - FRAME_PAD, y: area.y - FRAME_PAD, w: area.w + FRAME_PAD * 2, h: area.h + FRAME_PAD * 2 } : { x: c.x - 360, y: c.y - 210, w: 720, h: 420 };
    const id = newId('frame');
    update(b => ({ ...b, customFrames: [...b.customFrames, { id, title: t.frameDefault(frames.length + 1), x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h) }] }));
    setSelected([id]); setRenamingFrame(id);
  };
  const fitFrameToContent = (id: string) => {
    const frame = framesById.get(id); if (!frame) return;
    const inner = frameMembers(frame).map(itemRect).filter((r): r is Rect => !!r);
    if (!inner.length) return;
    const area = boundsOf(inner);
    const w = area.w + FRAME_PAD * 2;
    patchFrame(frame.id, { x: Math.round(area.x - FRAME_PAD), y: Math.round(area.y - FRAME_PAD), w: Math.round(w), h: Math.round(area.h + FRAME_PAD * 2 + limitsHeight(frame.limitations ?? [], w)) });
  };
  const autoArrange = () => update(c => ({ ...c, positions: Object.fromEntries(Object.entries(c.positions).filter(([id]) => !cardsById.has(id) || cardsById.get(id)!.custom)), frames: Object.fromEntries(Object.entries(c.frames).map(([id, o]) => [id, { ...(o.title !== undefined ? { title: o.title } : {}), ...(o.color ? { color: o.color } : {}), ...(o.hidden ? { hidden: true } : {}) }])) }));
  const resetBoard = () => { if (window.confirm(t.resetBoardConfirm)) { history.commit(emptyCanvas()); setEditing(null); setSelected([]); } };

  /* Pointer interactions */
  const popupAt = (event: React.MouseEvent) => { const r = (event.currentTarget as HTMLElement).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.bottom + 6 }; };
  const startConnect = (event: ReactPointerEvent, card: BoardCard, index: number) => {
    if (event.button !== 0 || event.altKey) return;
    event.stopPropagation(); event.preventDefault();
    const rect = rects.get(card.id)!, line = card.lines[index];
    setDrag({ kind: 'connect', from: card.id, keys: line.keys, text: line.text, start: { x: rect.x + rect.w, y: lineY(card, rect, index) } });
    setPointer({ x: event.clientX, y: event.clientY });
    stageRef.current?.setPointerCapture(event.pointerId);
  };
  const pointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    // Gestures below cancel the browser's focus change, so an open field is closed here: pressing anywhere else always finishes it.
    const field = document.activeElement as HTMLElement | null;
    if (field && isTyping(field) && !field.closest('.cm-toggle-head, .cm-note, .cm-frame-title, .cm-card')?.contains(target) && !target.closest('.cm-float-bar')) field.blur();
    // Alt+click on a code line hides it (the same as Line menu → Hide line).
    const line = event.button === 0 && event.altKey ? target.closest<HTMLElement>('.cm-line[data-line]') : null;
    const lineCard = line?.closest<HTMLElement>('section[data-card-id]')?.dataset.cardId;
    if (line && lineCard && editing?.id !== lineCard) { event.preventDefault(); window.getSelection()?.removeAllRanges(); hideLine(lineCard, Number(line.dataset.line)); return; }
    if (editing && !target.closest(`section[data-card-id="${editing.id}"]`)) commitEdit();
    // The right and middle buttons always grab the board, whatever is under the cursor.
    const grabButton = event.button === 1 || event.button === 2;
    if (!grabButton && target.closest('button, textarea, input, select, .cm-handle, .cm-edge-hit, .cm-legend, .cm-float-bar')) return;
    const panning = grabButton || (event.button === 0 && spaceRef.current);
    const head = target.closest<HTMLElement>('.cm-card-head'), note = target.closest<HTMLElement>('.cm-note'), resize = target.closest<HTMLElement>('.cm-note-resize');
    const frameHead = target.closest<HTMLElement>('.cm-frame-title'), frameResize = target.closest<HTMLElement>('.cm-frame-resize');
    const image = target.closest<HTMLElement>('.cm-image'), imageHandle = target.closest<HTMLElement>('.cm-image-handle');
    const gesture = `gesture-${++gestureRef.current}`;
    setContextMenu(null);
    if (panning) setDrag({ kind: 'pan', sx: event.clientX, sy: event.clientY, cam: camera, button: event.button });
    else if (event.button === 0 && resize && note) setDrag({ kind: 'resize', id: note.dataset.noteId!, sx: event.clientX, w0: note.offsetWidth, gesture });
    else if (event.button === 0 && frameResize) { const frame = framesById.get(frameResize.dataset.frameId!); if (!frame) return; setSelected([frame.id]); setDrag({ kind: 'frameResize', id: frame.id, sx: event.clientX, sy: event.clientY, handle: (frameResize.dataset.handle ?? 'se') as ImageHandle, rect: { x: frame.x, y: frame.y, w: frame.w, h: frame.h }, gesture }); }
    else if (event.button === 0 && imageHandle) { const item = imagesById.get(imageHandle.dataset.imageId!); if (!item) return; setDrag({ kind: 'imageResize', id: item.id, handle: imageHandle.dataset.handle as ImageHandle, sx: event.clientX, sy: event.clientY, rect: { x: item.x, y: item.y, w: item.w, h: item.h }, gesture }); }
    else if (event.button === 0 && (head || note || frameHead || image)) {
      const id = (head?.dataset.cardId ?? note?.dataset.noteId ?? frameHead?.dataset.frameId ?? image?.dataset.imageId)!;
      if ((note && noteEdit === id) || (frameHead && renamingFrame === id)) return;
      // Shift+click on a selected item drops it from the selection on release, so Shift can also mean "snap" while dragging it.
      const toggleOff = event.shiftKey && selected.includes(id) ? id : undefined;
      const next = event.shiftKey ? (selected.includes(id) ? selected : [...selected, id]) : selected.includes(id) ? selected : [id];
      setSelected(next);
      const origins: Record<string, Pos> = {};
      for (const item of withMembers(next)) { const p = itemPos(item); if (p) origins[item] = p; }
      setDrag({ kind: 'move', sx: event.clientX, sy: event.clientY, origins, moved: false, gesture, primary: id, toggleOff, noteClick: note && !event.shiftKey ? id : undefined });
    }
    else if (event.button === 0 && !target.closest('.cm-card')) { window.getSelection()?.removeAllRanges(); setDrag({ kind: 'marquee', sx: event.clientX, sy: event.clientY, base: event.shiftKey ? selected : [] }); setPointer({ x: event.clientX, y: event.clientY }); if (!event.shiftKey) setSelected([]); }
    else return;
    event.preventDefault(); window.getSelection()?.removeAllRanges(); event.currentTarget.setPointerCapture(event.pointerId);
  };
  /** The same grab for controls drawn over the board (tool buttons, legend, popups), which are outside the stage. */
  const grabFromChrome = (event: ReactPointerEvent<HTMLElement>) => {
    if ((event.button !== 1 && event.button !== 2) || stageRef.current?.contains(event.target as Node)) return;
    event.preventDefault();
    setDrag({ kind: 'pan', sx: event.clientX, sy: event.clientY, cam: camera, button: -1 });
    stageRef.current?.setPointerCapture(event.pointerId);
  };
  const pointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    mouseRef.current = { x: event.clientX, y: event.clientY };
    if (event.altKey !== altHeld) setAltHeld(event.altKey);
    if (!drag) return;
    if (drag.kind === 'pan') setCamera({ ...drag.cam, x: drag.cam.x + event.clientX - drag.sx, y: drag.cam.y + event.clientY - drag.sy });
    else if (drag.kind === 'connect') setPointer({ x: event.clientX, y: event.clientY });
    else if (drag.kind === 'resize') patchNote(drag.id, { w: Math.round(clamp(drag.w0 + (event.clientX - drag.sx) / camera.z, 120, 900)) }, drag.gesture);
    else if (drag.kind === 'frameResize') patchFrame(drag.id, resizeRect(drag.rect, drag.handle, (event.clientX - drag.sx) / camera.z, (event.clientY - drag.sy) / camera.z, true, 160, 100), drag.gesture);
    else if (drag.kind === 'imageResize') patchImage(drag.id, resizeRect(drag.rect, drag.handle, (event.clientX - drag.sx) / camera.z, (event.clientY - drag.sy) / camera.z, event.shiftKey), drag.gesture);
    else if (drag.kind === 'marquee') {
      setPointer({ x: event.clientX, y: event.clientY });
      // Hits are geometric (off-screen cards are not in the DOM); a frame joins only when fully enclosed, so dragging inside a frame selects its content.
      const a = toWorld(Math.min(drag.sx, event.clientX), Math.min(drag.sy, event.clientY)), b = toWorld(Math.max(drag.sx, event.clientX), Math.max(drag.sy, event.clientY));
      const area = { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
      const hits = [...view.cards.filter(card => intersects(area, rects.get(card.id)!)).map(card => card.id), ...view.notes.filter(note => intersects(area, itemRect(note.id)!)).map(note => note.id), ...canvas.images.filter(image => intersects(area, image)).map(image => image.id), ...frames.filter(frame => rectContains(area, frame)).map(frame => frame.id)];
      setSelected([...new Set([...drag.base, ...hits])]);
    } else {
      let dx = (event.clientX - drag.sx) / camera.z, dy = (event.clientY - drag.sy) / camera.z;
      if (!drag.moved && Math.hypot(dx, dy) * camera.z < 3) return;
      if (!drag.moved) setDrag({ ...drag, moved: true });
      // Shift snaps the grabbed item's corner to the board grid; the rest of the selection keeps its offsets.
      const anchor = drag.origins[drag.primary];
      if (event.shiftKey && anchor) { dx = Math.round((anchor.x + dx) / GRID) * GRID - anchor.x; dy = Math.round((anchor.y + dy) / GRID) * GRID - anchor.y; }
      setPositions(Object.fromEntries(Object.entries(drag.origins).map(([id, p]) => [id, { x: Math.round(p.x + dx), y: Math.round(p.y + dy) }])), drag.gesture);
    }
  };
  const pointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag?.kind === 'connect') {
      const hit = document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null;
      const imageId = hit?.closest<HTMLElement>('[data-image-id]')?.dataset.imageId, noteId = hit?.closest<HTMLElement>('[data-note-id]')?.dataset.noteId;
      // Pictures and notes take the arrow at the nearest point of their edge; a method is always reached at its title.
      const edgeTarget = imageId ? imagesById.get(imageId) : noteId ? itemRect(noteId) : undefined;
      const target = imageId ?? noteId ?? hit?.closest<HTMLElement>('[data-card-id]')?.dataset.cardId;
      const toPort = edgeTarget ? nearestPort(edgeTarget, toWorld(event.clientX, event.clientY)) : undefined;
      if (target && target !== drag.from) update(b => ({ ...b, customEdges: [...b.customEdges, { id: newId('arrow'), from: drag.from, fromKeys: drag.keys, fromText: drag.text, to: target, ...(toPort ? { toPort } : {}) }] }));
    }
    if (!drag && event.button === 0) setTimeout(() => { const next = readSelection(); if (next) setPopup(next); }, 0);
    // A right press that did not move the board opens the board menu at the cursor.
    if (drag?.kind === 'pan' && drag.button === 2 && Math.hypot(event.clientX - drag.sx, event.clientY - drag.sy) < 5) setContextMenu({ x: event.clientX, y: event.clientY, at: toWorld(event.clientX, event.clientY) });
    if (drag?.kind === 'move' && !drag.moved) {
      if (drag.toggleOff) setSelected(current => current.filter(id => id !== drag.toggleOff));
      // A note pressed and released in place opens for editing; moved past the threshold it was a drag.
      if (drag.noteClick) { setSelected([drag.noteClick]); setNoteEdit(drag.noteClick); }
    }
    setDrag(null); setPointer(null);
  };

  const cardActions = useStable<CardActions>({
    startEdit: card => startEdit(card), commitEdit, cancelEdit, restore: restoreCard, remove: id => { removeItems([id]); setSelected([]); },
    setDraft: draft => setEditing(draft), codeKeys, setColor: (id, color) => updateEdit(id, edit => ({ ...edit, color })), setBorder: (id, dashed) => updateEdit(id, edit => ({ ...edit, border: dashed ? 'dashed' : 'solid' })), unhide,
    grip: (event, cardId, index) => setPopup({ kind: 'line', ...popupAt(event), cardId, index }), connect: startConnect,
    toggleCollapsed: (cardId, toggle) => patchToggle(cardId, toggle.id, { collapsed: !toggle.collapsed }),
    hideToggle: (cardId, toggle, hidden) => patchToggle(cardId, toggle.id, hidden ? { hidden: true } : { hidden: false, collapsed: false }), toggleMenu: (event, cardId, toggle) => setPopup({ kind: 'toggle', ...popupAt(event), cardId, toggleId: toggle.id }),
    renameToggle: (cardId, toggle, title) => { if (title === undefined) { setRenaming(toggle.id); return; } if (title !== null) patchToggle(cardId, toggle.id, { title: title.trim() }); setRenaming(null); }
  });
  const frameActions = useStable<FrameActions>({ rename: id => setRenamingFrame(id), patch: (id, patch) => patchFrame(id, patch), fit: fitFrameToContent, remove: id => { removeItems([id]); setSelected([]); } });
  const imageActions = useStable<ImageActions>({ originalSize: id => { const image = imagesById.get(id), asset = image && canvas.assets[image.assetId]; if (image && asset) patchImage(id, { w: asset.w, h: asset.h }); }, remove: id => { removeItems([id]); setSelected([]); } });
  const goToCard = (id: string) => { const edge = view.edges.find(item => item.id === id), target = edge && targetRect(edge.to); if (target) setCamera(cam => ({ ...cam, x: stage.w / 2 - (target.x + target.w / 2) * cam.z, y: 80 - target.y * cam.z })); };
  const edgeActions = useStable<EdgeActions>({ style: styleEdge, goTo: goToCard, remove: id => { removeItems([id]); setSelected([]); } });
  const noteActions = useStable<NoteActions>({ edit: id => setNoteEdit(id), patch: patchNote, remove: id => { removeItems([id]); setSelected([]); }, size: (id, w, h) => setNoteSizes(current => current[id]?.w === w && current[id]?.h === h ? current : { ...current, [id]: { w, h } }) });

  /* Usage counts (CodeLens): approximate text matches on this board, computed only while the setting is on */
  const references = useMemo(() => refsMode === 'off' ? null : computeReferences(view.cards), [refsMode, view.cards]);
  const openRefs = refsOpen ? references?.get(refsOpen.cardId) : undefined;
  const jumpTo = (hit: RefHit) => {
    const rect = rects.get(hit.cardId), card = cardsById.get(hit.cardId); if (!rect || !card) return;
    const z = clamp(Math.max(camera.z, 0.9), MIN_ZOOM, 1.4), y = rect.y + lineCenter(card, hit.index);
    setCamera({ z, x: stage.w / 2 - (rect.x + Math.min(rect.w, 700) / 2) * z, y: stage.h / 2 - y * z });
    setRefCurrent(hit);
  };
  const refHits = useMemo(() => {
    const byCard = new Map<string, number[]>();
    if (refsMode === 'trace' && openRefs) for (const hit of openRefs.hits) byCard.set(hit.cardId, [...(byCard.get(hit.cardId) ?? []), hit.index]);
    return new Map([...byCard].map(([id, list]) => [id, list.join(',')]));
  }, [refsMode, openRefs]);
  const showRefs = (cardId: string, x: number, y: number) => {
    setRefCurrent(null);
    setRefsOpen(current => current?.cardId === cardId ? null : { cardId, x, y });
    const first = references?.get(cardId)?.hits[0];
    if (refsMode === 'trace' && first && refsOpen?.cardId !== cardId) jumpTo(first);
  };
  const refsActions = useStable({ show: showRefs });

  /* Render: only cards near the view are mounted; arrows are drawn when either end is near the view */
  const single = selected.length === 1 && !drag ? selected[0] : null;
  const viewArea = { x: (-camera.x - CULL_MARGIN) / camera.z, y: (-camera.y - CULL_MARGIN) / camera.z, w: (stage.w + CULL_MARGIN * 2) / camera.z, h: (stage.h + CULL_MARGIN * 2) / camera.z };
  const shown = view.cards.filter(card => intersects(viewArea, rects.get(card.id)!) || selected.includes(card.id) || editing?.id === card.id);
  const box = stageRef.current?.getBoundingClientRect();
  const pointerWorld = pointer && box ? screenToWorld(camera, pointer.x - box.left, pointer.y - box.top) : null;
  const connectPath = drag?.kind === 'connect' && pointerWorld ? `M ${drag.start.x} ${drag.start.y} C ${drag.start.x + 80} ${drag.start.y}, ${pointerWorld.x - 80} ${pointerWorld.y}, ${pointerWorld.x} ${pointerWorld.y}` : null;
  const targetRect = (id: string): Rect | undefined => rects.get(id) ?? imagesById.get(id) ?? (notesById.has(id) ? itemRect(id) ?? undefined : undefined);
  const shapes: EdgeShape[] = view.edges.flatMap(edge => {
    const from = cardsById.get(edge.from), a = rects.get(edge.from), b = targetRect(edge.to);
    if (!from || !a || !b || (!intersects(viewArea, a) && !intersects(viewArea, b))) return [];
    const startY = lineY(from, a, anchorIndex(from.lines, edge.anchorKeys, edge.anchorText));
    // A method is always reached at its title; only a picture takes an arrow at the point of its edge where it was dropped.
    if (!edge.toPort) return [{ edge, ...route(a, startY, b) }];
    const start = { x: a.x + a.w, y: startY }, end = portPoint(b, edge.toPort);
    const dx = end.x - start.x, dy = end.y - start.y, length = Math.hypot(dx, dy) || 1, ux = dx / length, uy = dy / length;
    return [{ edge, start, mid: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }, d: `M ${start.x} ${start.y} L ${end.x} ${end.y}`, head: `M ${end.x} ${end.y} L ${end.x - ux * 12 + uy * 5} ${end.y - uy * 12 - ux * 5} L ${end.x - ux * 12 - uy * 5} ${end.y - uy * 12 + ux * 5} Z` }];
  });
  if (refsMode === 'trace' && openRefs && refsOpen) {
    const def = rects.get(refsOpen.cardId);
    for (const hit of openRefs.hits) {
      const card = cardsById.get(hit.cardId), a = rects.get(hit.cardId);
      if (!card || !a || !def || hit.cardId === refsOpen.cardId) continue;
      const edge = { id: `ref-${hit.cardId}-${hit.index}`, from: hit.cardId, to: refsOpen.cardId, anchorKeys: [], anchorText: '', category: 'unchanged' as const, kind: 'reference' as const, dashed: true, custom: false, color: '#7fd7c4' };
      shapes.push({ edge, ...route(a, a.y + lineCenter(card, hit.index), def) });
    }
  }
  const pad = 400, layerRects = [...shown.map(card => rects.get(card.id)!), ...shapes.flatMap(shape => [targetRect(shape.edge.from), targetRect(shape.edge.to)].filter((r): r is Rect => !!r))];
  const bounds = layerRects.length ? { x: Math.min(...layerRects.map(r => r.x)) - pad, y: Math.min(...layerRects.map(r => r.y)) - pad, r: Math.max(...layerRects.map(r => r.x + r.w)) + pad, b: Math.max(...layerRects.map(r => r.y + r.h)) + pad } : { x: -pad, y: -pad, r: pad, b: pad };
  if (pointerWorld) { bounds.x = Math.min(bounds.x, pointerWorld.x - 50); bounds.y = Math.min(bounds.y, pointerWorld.y - 50); bounds.r = Math.max(bounds.r, pointerWorld.x + 50); bounds.b = Math.max(bounds.b, pointerWorld.y + 50); }
  // The frame the view is on: the only one mostly in sight, or the one filling the view; with several in sight it is the whole board.
  const viewport = { x: -camera.x / camera.z, y: -camera.y / camera.z, w: stage.w / camera.z, h: stage.h / camera.z };
  const framesInSight = frames.filter(frame => overlapArea(viewport, frame) >= frame.w * frame.h * 0.5);
  const nearestFrame = frames.reduce<BoardFrame | null>((best, frame) => overlapArea(viewport, frame) > (best ? overlapArea(viewport, best) : 0) ? frame : best, null);
  const currentFrameId = framesInSight.length === 1 ? framesInSight[0].id : nearestFrame && (!framesInSight.length || overlapArea(viewport, nearestFrame) >= viewport.w * viewport.h * 0.35) ? nearestFrame.id : null;
  const singleEdge = single ? shapes.find(shape => shape.edge.id === single) : undefined;
  const entryCard = [...entryIds].map(id => cardsById.get(id)).find(Boolean);
  const popupCard = popup ? cardsById.get(popup.cardId) : undefined;
  const popupToggle = popup?.kind === 'toggle' ? popupCard?.toggles.find(g => g.toggle.id === popup.toggleId)?.toggle : undefined;
  const marquee = drag?.kind === 'marquee' && pointer && box ? { left: Math.min(drag.sx, pointer.x) - box.left, top: Math.min(drag.sy, pointer.y) - box.top, width: Math.abs(pointer.x - drag.sx), height: Math.abs(pointer.y - drag.sy) } : null;
  const isEmpty = !view.cards.length && !view.notes.length && !frames.length && !canvas.images.length;

  return <>
    {notice && <div className="error" role="status">{notice}<button onClick={() => setNotice('')}>{t.dismiss}</button></div>}
    <main className="diagram-shell cm-shell" onPointerDown={grabFromChrome} onContextMenu={event => event.preventDefault()}>
      <div className="cm-toolbar" role="toolbar" aria-label={t.boardTools}>
        <button className={`cm-changes${showChanges ? ' active' : ''}`} aria-pressed={showChanges} aria-label={t.highlightChanges} onClick={() => setShowChanges(on => !on)} title={showChanges ? t.changesOnHint : t.changesOffHint}><GitCompareArrows size={16}/><span>{t.highlightChanges}</span><span className="cm-switch" aria-hidden="true"/></button>
        {frames.length > 0 && <FramePicker frames={frames} currentId={currentFrameId} onWholeBoard={fit} onPick={id => { const frame = framesById.get(id); if (frame) { fitTo({ x: frame.x, y: frame.y - 40, w: frame.w, h: frame.h + 40 }); setSelected([frame.id]); } }}/>}
        <div className="toolbar-spacer"/>
        <CreateMenu items={[{ icon: <Plus size={14}/>, label: t.addCard, run: () => addCard() }, { icon: <StickyNote size={14}/>, label: t.addNote, run: () => { const c = viewCenter(); addNoteAt({ x: c.x - 100, y: c.y - 30 }); } }, { icon: <Frame size={14}/>, label: selected.length ? t.addFrameAround : t.frame, run: () => addFrame() }]}/>
        <div className="tool-group icons"><button onClick={undo} disabled={!history.canUndo} title={t.undo} aria-label={t.undo}><Undo2 size={16}/></button><button onClick={redo} disabled={!history.canRedo} title={t.redo} aria-label={t.redo}><Redo2 size={16}/></button></div>
        <div className="zoom-control"><button aria-label={t.zoomOut} onClick={() => zoomCenter(1 / 1.2)}><Minus size={16}/></button><span>{Math.round(camera.z * 100)}%</span><button aria-label={t.zoomIn} onClick={() => zoomCenter(1.2)}><Plus size={16}/></button></div>
        <div className="tool-group icons">
          <button onClick={fit} title={t.fitDiagram} aria-label={t.fitDiagram}><Focus size={16}/></button>
          <button onClick={autoArrange} title={t.autoLayout} aria-label={t.autoLayout}><LayoutGrid size={16}/></button>
          <button onClick={resetBoard} title={t.resetBoard} aria-label={t.resetBoard}><RotateCcw size={16}/></button>
      </div>
        </div>
      <div className="context-strip" tabIndex={0} aria-label={t.boardInfo}><Info size={13}/>{selected.length > 1 && <span className="cm-selected-count">{t.selectedCount(selected.length)}</span>}<div className="cm-info-body"><span>{t.staticSource}</span>{entryCard && <span className="entry-label"><Play size={13}/> {t.entry}: <code>{entryCard.title}</code></span>}<span>{t.boardStats(view.cards.length, view.edges.length)}</span>{frames.length > 0 && <span>{t.framesCount(frames.length)}</span>}</div></div>
      <div ref={stageRef} className={`cm-canvas ${drag?.kind === 'pan' ? 'panning' : ''} ${drag?.kind === 'connect' ? 'connecting' : ''} ${altHeld ? 'alt-held' : ''}`} style={{ backgroundPosition: `${camera.x}px ${camera.y}px`, backgroundSize: `${24 * camera.z}px ${24 * camera.z}px`, ['--hide-hint' as string]: JSON.stringify(t.clickHides) }} onDragStart={event => event.preventDefault()} onPointerCancel={() => { setDrag(null); setPointer(null); }} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onLostPointerCapture={() => { if (drag && drag.kind !== 'connect') { setDrag(null); setPointer(null); } }} onContextMenu={event => event.preventDefault()} onDoubleClick={event => { if (!(event.target as HTMLElement).closest('.cm-card, .cm-note, .cm-image, .cm-frame-title, button')) addNoteAt(toWorld(event.clientX, event.clientY)); }}
        onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }} onDrop={event => { const files = imageFiles(event.dataTransfer); if (!files.length) return; event.preventDefault(); event.stopPropagation(); void insertImages(files, toWorld(event.clientX, event.clientY)); }} aria-label={t.codeMap}>
        <div className="cm-world" style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.z})` }}>
          {[...frames].sort((a, b) => b.w * b.h - a.w * a.h).map(frame => <FrameView key={frame.id} frame={frame} selected={selected.includes(frame.id)} toolbarZoom={single === frame.id ? camera.z : null} zoom={camera.z} renaming={renamingFrame === frame.id} actions={frameActions}/>)}
          {canvas.images.filter(image => intersects(viewArea, image) || selected.includes(image.id)).map(image => { const asset = canvas.assets[image.assetId]; return asset && <ImageView key={image.id} id={image.id} src={assetUrl(image.assetId, asset)} x={image.x} y={image.y} w={image.w} h={image.h} selected={selected.includes(image.id)} toolbarZoom={single === image.id ? camera.z : null} actions={imageActions}/>; })}
          {shown.map(card => { const rect = rects.get(card.id)!; return <CardView key={card.id} card={card} x={rect.x} y={rect.y} w={rect.w} isEntry={entryIds.has(card.id)} selected={selected.includes(card.id)} toolbarZoom={single === card.id ? camera.z : null} draft={editing?.id === card.id ? editing : null} anchors={anchors.get(card.id) ?? ''} refCount={references ? references.get(card.id)?.hits.length ?? null : null} refLines={refHits.get(card.id) ?? ''} refCurrent={refCurrent?.cardId === card.id ? refCurrent.index : -1} refsActions={refsActions} renaming={renaming && card.toggles.some(g => g.toggle.id === renaming) ? renaming : null} actions={cardActions}/>; })}
          {view.notes.map(note => { const p = notePos(note); return <NoteView key={note.id} id={note.id} text={note.text} fromReport={note.fromReport} x={p.x} y={p.y} w={note.w} color={note.color} selected={selected.includes(note.id)} editing={noteEdit === note.id} toolbarZoom={single === note.id ? camera.z : null} actions={noteActions}/>; })}
          <EdgeLayer shapes={shapes} bounds={bounds} active={hoverEdge} selected={selected} connectPath={connectPath} connectColor={drag?.kind === 'connect' ? cardsById.get(drag.from)?.color : undefined} onHover={setHoverEdge} onPick={(edge, additive) => setSelected(current => additive ? (current.includes(edge.id) ? current.filter(id => id !== edge.id) : [...current, edge.id]) : [edge.id])}/>
          {singleEdge && <EdgeToolbar edge={singleEdge.edge} at={singleEdge.mid} zoom={camera.z} ownColor={canvas.edgeStyles[singleEdge.edge.id]?.color} actions={edgeActions}/>}
        </div>
        {marquee && <div className="cm-marquee" style={marquee}/>}
        {isEmpty && <div className="cm-empty"><strong>{t.emptyBoardTitle}</strong><span>{t.emptyBoardBody}</span></div>}
      </div>
      <Legend/>
      {refsMode === 'peek' && openRefs && refsOpen && <aside className="cm-refs-peek" aria-label={t.refsTitle(openRefs.name)} onPointerDown={grabFromChrome}>
        <header><strong>{t.refsTitle(openRefs.name)}</strong><span>{t.refsApprox(openRefs.hits.length)}</span><button aria-label={t.close} title={t.close} onClick={() => { setRefsOpen(null); setRefCurrent(null); }}><X size={14}/></button></header>
        <p className="cm-refs-note">{t.refsHonest}</p>
        {[...new Set(openRefs.hits.map(hit => hit.cardId))].map(cardId => <section key={cardId}><h4>{cardsById.get(cardId)?.title || t.untitledCard}</h4>{openRefs.hits.filter(hit => hit.cardId === cardId).map(hit => <button key={hit.index} className={refCurrent?.cardId === hit.cardId && refCurrent.index === hit.index ? 'active' : ''} onClick={() => jumpTo(hit)}><span>{hit.number ?? hit.index + 1}</span><code>{hit.text}</code></button>)}</section>)}
        {!openRefs.hits.length && <p className="cm-refs-empty">{t.refsNone}</p>}
      </aside>}
      {refsMode === 'trace' && openRefs && refsOpen && <div className="cm-refs-nav" role="toolbar" aria-label={t.refsTitle(openRefs.name)} onPointerDown={grabFromChrome}>
        <strong>{openRefs.name}</strong>
        {openRefs.hits.length ? <><button aria-label={t.refsPrev} title={t.refsPrev} onClick={() => { const i = openRefs.hits.findIndex(hit => hit === refCurrent || (hit.cardId === refCurrent?.cardId && hit.index === refCurrent.index)); jumpTo(openRefs.hits[(i - 1 + openRefs.hits.length) % openRefs.hits.length]); }}><ChevronLeft size={14}/></button>
          <span>{Math.max(1, openRefs.hits.findIndex(hit => hit.cardId === refCurrent?.cardId && hit.index === refCurrent?.index) + 1)} / {openRefs.hits.length}</span>
          <button aria-label={t.refsNext} title={t.refsNext} onClick={() => { const i = openRefs.hits.findIndex(hit => hit.cardId === refCurrent?.cardId && hit.index === refCurrent?.index); jumpTo(openRefs.hits[(i + 1) % openRefs.hits.length]); }}><ChevronRight size={14}/></button></> : <span>{t.refsNone}</span>}
        <small title={t.refsHonest}>{t.refsApproxShort}</small>
        <button aria-label={t.close} title={t.close} onClick={() => { setRefsOpen(null); setRefCurrent(null); }}><X size={14}/></button>
      </div>}
    </main>
    {refsMode === 'popover' && openRefs && refsOpen && <div className="cm-popup cm-refs-pop" role="menu" aria-label={t.refsTitle(openRefs.name)} style={{ left: clamp(refsOpen.x, 220, window.innerWidth - 220), top: Math.min(refsOpen.y, window.innerHeight - 320) }} onPointerDown={grabFromChrome}>
      <div className="cm-refs-head"><strong>{t.refsTitle(openRefs.name)}</strong><span title={t.refsHonest}>{t.refsApprox(openRefs.hits.length)}</span></div>
      <div className="cm-refs-list">{openRefs.hits.map(hit => <button key={`${hit.cardId}:${hit.index}`} role="menuitem" onClick={() => { jumpTo(hit); setRefsOpen(null); }}><span className="cm-refs-where">{cardsById.get(hit.cardId)?.title || t.untitledCard}<i>:{hit.number ?? hit.index + 1}</i></span><code>{hit.text}</code></button>)}
        {!openRefs.hits.length && <p className="cm-refs-empty">{t.refsNone}</p>}</div>
      <p className="cm-refs-note">{t.refsHonest}</p>
    </div>}
    {contextMenu && <div className="cm-popup cm-context-menu" role="menu" aria-label={t.boardMenu} style={{ left: Math.min(contextMenu.x, window.innerWidth - 240), top: Math.min(contextMenu.y, window.innerHeight - 260) }} onContextMenu={event => event.preventDefault()}><div className="cm-menu">
      <button role="menuitem" onClick={() => { setContextMenu(null); addCard({ x: contextMenu.at.x + 230, y: contextMenu.at.y + 120 }); }}><Plus size={15}/> {t.addCard}</button>
      <button role="menuitem" onClick={() => { setContextMenu(null); addNoteAt(contextMenu.at); }}><StickyNote size={15}/> {t.addNote}</button>
      <button role="menuitem" onClick={() => { setContextMenu(null); addFrame(contextMenu.at); }}><Frame size={15}/> {t.frame}</button>
      <button role="menuitem" onClick={async () => { const at = contextMenu.at; setContextMenu(null); let clip = clipRef.current; try { clip = readClip(await navigator.clipboard.readText()) ?? clip; } catch { /* clipboard read not allowed: use this board's own copy */ } paste(clip, at); }}><ClipboardPaste size={15}/> {t.pasteHere}</button>
      <div className="cm-menu-sep"/>
      <button role="menuitem" onClick={() => { setContextMenu(null); setSelected([...view.cards.map(card => card.id), ...view.notes.map(note => note.id), ...canvas.images.map(image => image.id), ...frames.map(frame => frame.id)]); }}><BoxSelect size={15}/> {t.selectAll}<kbd>Ctrl+A</kbd></button>
      <button role="menuitem" onClick={() => { setContextMenu(null); fit(); }}><Focus size={15}/> {t.fitDiagram}</button>
    </div></div>}
    {popup && popupCard && <div className="cm-popup" role="menu" style={{ left: clamp(popup.x, 150, window.innerWidth - 150), top: popup.kind === 'selection' ? Math.max(70, popup.y - 52) : Math.min(popup.y, window.innerHeight - 220) }} onContextMenu={event => event.preventDefault()} onPointerDown={event => { grabFromChrome(event); if (!(event.target as HTMLElement).closest('input')) event.preventDefault(); }}>
      {popup.kind === 'selection' && <div className="cm-popup-row">
        <ColorMenu icon={<Highlighter size={14}/>} label={t.highlight}><Swatches colors={MARKERS} onPick={color => applyMark(popup.cardId, popup.ranges, 'highlight', color)} label={markerLabel}/>
        <button className="cm-swatch-clear" title={t.clearHighlight} aria-label={t.clearHighlight} onClick={() => applyMark(popup.cardId, popup.ranges, 'highlight', '')}><X size={12}/></button></ColorMenu>
        <ColorMenu icon={<Underline size={14}/>} label={t.underline}><Swatches colors={MARKERS} onPick={color => applyMark(popup.cardId, popup.ranges, 'underline', color)} label={color => `${t.underline} ${color}`}/>
        <button className="cm-swatch-clear" title={t.clearUnderline} aria-label={t.clearUnderline} onClick={() => applyMark(popup.cardId, popup.ranges, 'underline', '')}><X size={12}/></button></ColorMenu>
        <button className={`cm-color-toggle${hasMark(popup.cardId, popup.ranges, 'bold') ? ' active' : ''}`} title={t.bold} aria-label={t.bold} aria-pressed={hasMark(popup.cardId, popup.ranges, 'bold')} onClick={() => toggleMark(popup.cardId, popup.ranges, 'bold')}><Bold size={14}/></button>
        <button className={`cm-color-toggle${hasMark(popup.cardId, popup.ranges, 'italic') ? ' active' : ''}`} title={t.italic} aria-label={t.italic} aria-pressed={hasMark(popup.cardId, popup.ranges, 'italic')} onClick={() => toggleMark(popup.cardId, popup.ranges, 'italic')}><Italic size={14}/></button>
        <span className="cm-sep"/>
        <button className="cm-popup-btn" onClick={() => makeToggle(popup.cardId, popup.ranges[0].index, popup.ranges[popup.ranges.length - 1].index)}><ListCollapse size={14}/> {t.toggleList}</button>
      </div>}
      {popup.kind === 'line' && <div className="cm-menu">
        <button onClick={() => { const sel = readSelection(); const ranges = sel?.kind === 'selection' && sel.cardId === popup.cardId ? sel.ranges : null; makeToggle(popup.cardId, ranges ? ranges[0].index : popup.index, ranges ? ranges[ranges.length - 1].index : blockEnd(popupCard.lines, popup.index)); }}><ListCollapse size={15}/> {t.turnIntoToggle}</button>
        <div className="cm-menu-label"><Highlighter size={13}/> {t.highlightLine}</div>
        <div className="cm-menu-swatches"><Swatches colors={MARKERS} onPick={color => applyMarker(popup.cardId, [{ index: popup.index, start: 0, end: popupCard.lines[popup.index]?.text.length ?? 0 }], color)} label={markerLabel}/><button className="cm-swatch-clear" title={t.clearHighlight} aria-label={t.clearHighlight} onClick={() => applyMarker(popup.cardId, [{ index: popup.index, start: 0, end: popupCard.lines[popup.index]?.text.length ?? 0 }], '')}><X size={13}/></button></div>
        <button onClick={() => hideLine(popup.cardId, popup.index)}><EyeOff size={15}/> {t.hideLine}<kbd>Alt+click</kbd></button>
      </div>}
      {popup.kind === 'toggle' && popupToggle && <div className="cm-menu">
        <button onClick={() => { setRenaming(popupToggle.id); setPopup(null); }}><Pencil size={15}/> {t.rename}</button>
        <div className="cm-menu-label">{t.color}</div>
        <div className="cm-menu-swatches"><Swatches colors={TOGGLE_COLORS} value={popupToggle.color} onPick={color => patchToggle(popup.cardId, popupToggle.id, { color })} label={colorLabel} round/></div>
        <button onClick={() => { patchToggle(popup.cardId, popupToggle.id, null); setPopup(null); }}><Trash2 size={15}/> {t.ungroup}</button>
      </div>}
    </div>}
  </>;
}
