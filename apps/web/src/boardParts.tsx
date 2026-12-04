import { memo, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, Crosshair, Frame, Maximize, Palette, Pencil, Plus, Scan, Trash2 } from 'lucide-react';
import { useT } from './i18n';
import { useDismiss } from './settings';
import { FRAME_PAD, type BoardEdge, type BoardFrame, type EdgeCategory, type EdgeStyle, type FrameOverride, type Pos } from './codeMapModel';

export const EDGE_COLOR: Record<EdgeCategory, string> = { newMethod: '#5fd49a', newCall: '#62c3f0', removed: '#f19a9f', modified: '#eec287', unchanged: '#aec1d3', custom: '#c8a5ff' };
/** Arrow colours offered by the arrow mini bar; '' restores the arrow's own colour. */
export const ARROW_COLORS = ['', '#aec1d3', '#62c3f0', '#5fd49a', '#eec287', '#ffa95c', '#f19a9f', '#ff7a6b', '#c49bff', '#ff8fb1'];
export const edgeColor = (edge: BoardEdge) => edge.color ?? EDGE_COLOR[edge.category];
export const MARKERS = ['#f5d90a', '#5fd49a', '#62c3f0', '#c49bff', '#ff8fb1', '#ffa95c'];
export const TOGGLE_COLORS = ['', '#8b9bb0', '#a58cf5', '#62c3f0', '#5fd49a', '#eec287', '#f19a9f'];
/** Card and frame accents: they colour only the border and the title text, never the whole block. */
export const ACCENTS = ['', '#62c3f0', '#5fd49a', '#eec287', '#ffa95c', '#f19a9f', '#ff8fb1', '#7fd7c4', '#aec1d3'];
export const NOTE_COLORS: Record<string, { bg: string; border: string }> = { violet: { bg: '#2a2740', border: '#6a5fa8' }, yellow: { bg: '#3a3420', border: '#b0953e' }, green: { bg: '#1e3329', border: '#459670' }, blue: { bg: '#1c2b3d', border: '#4a74a3' }, pink: { bg: '#3a2232', border: '#a65080' }, gray: { bg: '#232a34', border: '#5b6a7f' } };

export function Swatches({ colors, value, onPick, label, round, paint: fill = color => color }: { colors: string[]; value?: string; onPick: (color: string) => void; label: (color: string) => string; round?: boolean; paint?: (color: string) => string }) {
  return <div className="cm-swatches">{colors.map(color => <button key={color || 'none'} className={`cm-swatch${round ? ' round' : ''}${value === color ? ' active' : ''}${color ? '' : ' none'}`} style={color ? { ['--sw' as string]: fill(color) } : undefined} title={label(color)} aria-label={label(color)} onPointerDown={event => event.preventDefault()} onClick={() => onPick(color)}/>)}</div>;
}

/** A button that reveals its colour swatches next to it, so a mini bar stays small until colours are wanted. */
export function ColorMenu({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <>
    <button className={`cm-color-toggle${open ? ' active' : ''}`} aria-expanded={open} title={label} aria-label={label} onPointerDown={event => event.preventDefault()} onClick={() => setOpen(value => !value)}>{icon}</button>
    {open && children}
  </>;
}

/** One button that opens the list of things that can be added to the board. */
export function CreateMenu({ items }: { items: Array<{ icon: ReactNode; label: string; run: () => void }> }) {
  const t = useT();
  const [open, setOpen] = useState(false), root = useRef<HTMLDivElement>(null);
  useDismiss(root, open, () => setOpen(false));
  return <div className="cm-drop" ref={root}>
    <button className="cm-drop-button" aria-haspopup="menu" aria-expanded={open} aria-label={t.create} title={t.create} onClick={() => setOpen(value => !value)}><Plus size={14}/><span>{t.create}</span><ChevronDown size={13}/></button>
    {open && <div className="cm-drop-menu" role="menu">{items.map(item => <button key={item.label} role="menuitem" onClick={() => { setOpen(false); item.run(); }}>{item.icon}<span>{item.label}</span></button>)}</div>}
  </div>;
}

/** Says which frame the view is on and jumps to any frame. The label follows the view, so it never shows a stale pick. */
export function FramePicker({ frames, currentId, onPick, onWholeBoard }: { frames: BoardFrame[]; currentId: string | null; onPick: (id: string) => void; onWholeBoard: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(false), root = useRef<HTMLDivElement>(null);
  useDismiss(root, open, () => setOpen(false));
  const current = frames.find(frame => frame.id === currentId);
  const choose = (action: () => void) => { action(); setOpen(false); };
  return <div className="cm-drop" ref={root}>
    <button className="cm-drop-button cm-frame-current" aria-haspopup="menu" aria-expanded={open} title={t.jumpToFrame} onClick={() => setOpen(value => !value)}><Frame size={14}/><span>{current ? current.title || t.untitledFrame : t.framesCount(frames.length)}</span><ChevronDown size={13}/></button>
    {open && <div className="cm-drop-menu" role="menu">
      <button role="menuitem" className={current ? '' : 'active'} onClick={() => choose(onWholeBoard)}><i className="cm-frame-dot"/><span>{t.wholeBoard}</span>{!current && <Check size={13}/>}</button>
      {frames.map(frame => <button key={frame.id} role="menuitem" className={frame.id === currentId ? 'active' : ''} onClick={() => choose(() => onPick(frame.id))}><i className="cm-frame-dot" style={frame.color ? { background: frame.color } : undefined}/><span>{frame.title || t.untitledFrame}</span>{frame.id === currentId && <Check size={13}/>}</button>)}
    </div>}
  </div>;
}

const LineSample = ({ dashed }: { dashed: boolean }) => <svg width="22" height="10" aria-hidden="true"><line x1="1" y1="5" x2="21" y2="5" stroke="currentColor" strokeWidth="2.2" strokeDasharray={dashed ? '4 3' : undefined}/></svg>;
/** Solid or dashed, for an arrow's line or a card's border. */
export function LineStyleButtons({ dashed, onPick }: { dashed: boolean; onPick: (dashed: boolean) => void }) {
  const t = useT();
  return <>
    <button className={dashed ? '' : 'active'} aria-pressed={!dashed} title={t.solidLine} aria-label={t.solidLine} onClick={() => onPick(false)}><LineSample dashed={false}/></button>
    <button className={dashed ? 'active' : ''} aria-pressed={dashed} title={t.dashedLine} aria-label={t.dashedLine} onClick={() => onPick(true)}><LineSample dashed/></button>
  </>;
}

export type FrameActions = { rename: (id: string | null) => void; patch: (id: string, patch: FrameOverride) => void; fit: (id: string) => void; remove: (id: string) => void };

function FrameViewBase({ frame, selected, toolbarZoom, zoom, renaming, actions }: { frame: BoardFrame; selected: boolean; toolbarZoom: number | null; zoom: number; renaming: boolean; actions: FrameActions }) {
  const t = useT();
  const scale = { transform: `scale(${1 / zoom})` };
  return <div className={`cm-frame${selected ? ' selected' : ''}${frame.color ? ' colored' : ''}`} data-frame-id={frame.id} style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h, ['--screen' as string]: 1 / zoom, ...(frame.color ? { ['--fc' as string]: frame.color } : {}) }} aria-label={`${t.frame}: ${frame.title}`}>
    <div className="cm-frame-title" data-frame-id={frame.id} title={frame.summary} style={{ ...scale, maxWidth: frame.w * zoom }} onDoubleClick={event => { event.stopPropagation(); actions.rename(frame.id); }}>
      {renaming ? <input autoFocus defaultValue={frame.title} placeholder={t.untitledFrame} aria-label={t.frameTitle} onBlur={event => { actions.patch(frame.id, { title: event.target.value.trim() }); actions.rename(null); }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') actions.rename(null); }}/> : <span>{frame.title || <em>{t.untitledFrame}</em>}</span>}
    </div>
    {toolbarZoom !== null && !renaming && <div className="cm-float-bar cm-frame-toolbar" style={{ transform: `scale(${1 / toolbarZoom})`, marginBottom: 40 / toolbarZoom }}>
      <Palette size={14} className="cm-popup-icon"/><Swatches colors={ACCENTS} value={frame.color ?? ''} onPick={color => actions.patch(frame.id, { color })} label={color => color ? `${t.color} ${color}` : t.noColor} round/>
      <span className="cm-sep"/>
      <button title={t.rename} aria-label={t.rename} onClick={() => actions.rename(frame.id)}><Pencil size={13}/></button>
      <button title={t.fitFrame} aria-label={t.fitFrame} onClick={() => actions.fit(frame.id)}><Scan size={13}/></button>
      <button title={t.deleteFrame} aria-label={t.deleteFrame} onClick={() => actions.remove(frame.id)}><Trash2 size={13}/></button>
    </div>}
    {!!frame.limitations?.length && <div className="cm-frame-limits" style={{ left: FRAME_PAD, right: FRAME_PAD, bottom: FRAME_PAD / 2 }}><b>{t.frameLimits}</b><ul>{frame.limitations.map((item, i) => <li key={i}>{item}</li>)}</ul></div>}
    {IMAGE_HANDLES.map(handle => <span key={handle} className={`cm-frame-resize cm-frame-handle ${handle}`} data-frame-id={frame.id} data-handle={handle} title={t.resizeFrame}/>)}
  </div>;
}
export const FrameView = memo(FrameViewBase);

export type NoteActions = { edit: (id: string | null) => void; patch: (id: string, patch: { text?: string; w?: number; color?: string }, group?: string) => void; remove: (id: string) => void; size: (id: string, w: number, h: number) => void };
type NoteProps = { id: string; text: string; fromReport: boolean; x: number; y: number; w?: number; color?: string; selected: boolean; editing: boolean; toolbarZoom: number | null; actions: NoteActions };

function NoteViewBase({ id, text, fromReport, x, y, w, color, selected, editing, toolbarZoom, actions }: NoteProps) {
  const t = useT();
  const current = color ?? (fromReport ? 'blue' : 'violet'), palette = NOTE_COLORS[current] ?? NOTE_COLORS.violet;
  const root = useRef<HTMLDivElement>(null), field = useRef<HTMLTextAreaElement>(null), shown = useRef(0);
  // The note keeps its look while edited: the same width it had as text, and a field that grows with the text instead of scrolling.
  useLayoutEffect(() => {
    const el = root.current; if (!el) return;
    if (!editing) shown.current = el.offsetWidth;
    const area = field.current; if (area) { area.style.height = '0px'; area.style.height = `${area.scrollHeight}px`; }
    actions.size(id, el.offsetWidth, el.offsetHeight);
  });
  return <div ref={root} className={`cm-note${fromReport ? ' from-report' : ''}${selected ? ' selected' : ''}${w ? ' sized' : ''}${editing ? ' editing' : ''}`} data-note-id={id} style={{ left: x, top: y, width: w ?? (editing && shown.current ? shown.current : undefined), background: palette.bg, borderColor: palette.border }} onDoubleClick={event => { event.stopPropagation(); actions.edit(id); }}>
    {editing ? <textarea ref={field} autoFocus value={text} placeholder={t.notePlaceholder} rows={1} onFocus={event => { const end = event.currentTarget.value.length; event.currentTarget.setSelectionRange(end, end); }} onChange={event => actions.patch(id, { text: event.target.value }, `note-${id}`)} onBlur={() => actions.edit(null)} onKeyDown={event => { if (event.key === 'Escape' || (event.key === 'Enter' && (event.ctrlKey || event.metaKey))) actions.edit(null); }}/> : <p>{text || <em>{t.notePlaceholder}</em>}</p>}
    {fromReport && <small>{t.reportNote}</small>}
    <span className="cm-note-resize" title={t.resizeNote}/>
    {toolbarZoom !== null && <div className="cm-float-bar cm-note-toolbar" style={{ transform: `scale(${1 / toolbarZoom})` }}>
      <Swatches colors={Object.keys(NOTE_COLORS)} value={current} onPick={next => actions.patch(id, { color: next })} label={name => `${t.color} ${name}`} paint={name => NOTE_COLORS[name].border} round/>
      <span className="cm-sep"/>
      <button title={t.editNote} aria-label={t.editNote} onClick={() => actions.edit(id)}><Pencil size={13}/></button>
      <button title={t.deleteItem} aria-label={t.deleteItem} onClick={() => actions.remove(id)}><Trash2 size={13}/></button>
    </div>}
  </div>;
}
export const NoteView = memo(NoteViewBase);

export type EdgeShape = { edge: BoardEdge; d: string; head: string; start: Pos; mid: Pos };

/** Class relations of a side frame: hollow head = inherits (UML style), solid head = owns / creates; both labelled. */
export const RELATION_COLOR = { inherits: '#a58cf5', owns: '#eec287' } as const;
export function EdgeLayer({ shapes, bounds, active, selected, connectPath, connectColor, onHover, onPick }: { shapes: EdgeShape[]; bounds: { x: number; y: number; r: number; b: number }; active: string | null; selected: string[]; connectPath: string | null; connectColor?: string; onHover: (id: string | null) => void; onPick: (edge: BoardEdge, additive: boolean) => void }) {
  const t = useT();
  // Sized to the content instead of a 1×1 overflow box, which avoids stale repaints ("trails") while items move.
  return <svg className="cm-edges" style={{ left: bounds.x, top: bounds.y }} width={bounds.r - bounds.x} height={bounds.b - bounds.y} viewBox={`${bounds.x} ${bounds.y} ${bounds.r - bounds.x} ${bounds.b - bounds.y}`}>
    {shapes.map(({ edge, d, head, start, mid }) => {
      const on = active === edge.id || selected.includes(edge.id);
      return <g key={edge.id} className={`cm-edge ${edge.category}${on ? ' active' : ''}${selected.includes(edge.id) ? ' selected' : ''}`} data-category={edge.category} data-edge-id={edge.id} data-kind={edge.kind} style={{ color: edge.color ?? (edge.kind === 'inherits' ? RELATION_COLOR.inherits : edge.kind === 'owns' ? RELATION_COLOR.owns : edgeColor(edge)) }}>
        <path d={d} fill="none" stroke="currentColor" strokeWidth={on ? 3.5 : edge.category === 'newMethod' ? 3 : 2.2} strokeDasharray={edge.dashed ? '9 6' : undefined}/>
        <path d={head} fill={edge.kind === 'inherits' ? '#0e151f' : 'currentColor'} stroke="currentColor" strokeWidth={edge.kind === 'inherits' ? 2 : 0}/>
        {(edge.kind === 'inherits' || edge.kind === 'owns') && <text className="cm-edge-label" x={mid.x} y={mid.y - 6} textAnchor="middle" fill="currentColor" fontSize="12">{edge.kind === 'inherits' ? t.edgeInherits : t.edgeOwns}</text>}
        <circle cx={start.x} cy={start.y} r={edge.category === 'newCall' ? 6 : 4.5} fill={edge.category === 'newCall' ? '#0e151f' : 'currentColor'} stroke="currentColor" strokeWidth="2"/>
        {edge.category === 'newCall' && <path d={`M ${start.x - 3} ${start.y} H ${start.x + 3} M ${start.x} ${start.y - 3} V ${start.y + 3}`} stroke="currentColor" strokeWidth="1.6"/>}
        <path className="cm-edge-hit" d={d} fill="none" stroke="transparent" strokeWidth="16" onPointerEnter={() => onHover(edge.id)} onPointerLeave={() => onHover(null)} onClick={event => onPick(edge, event.shiftKey)}/>
      </g>;
    })}
    {connectPath && <path className="cm-connect" d={connectPath} fill="none" stroke={connectColor ?? EDGE_COLOR.custom} strokeWidth="2.5" strokeDasharray="6 5"/>}
  </svg>;
}

export type EdgeActions = { style: (id: string, style: EdgeStyle) => void; goTo: (id: string) => void; remove: (id: string) => void };
/** Mini bar of a selected arrow (from the analysis or the user's own): colour, solid or dashed, jump to the called card, delete. */
export function EdgeToolbar({ edge, at, zoom, ownColor, actions }: { edge: BoardEdge; at: Pos; zoom: number; ownColor: string | undefined; actions: EdgeActions }) {
  const t = useT();
  return <div className="cm-float-bar cm-edge-toolbar" style={{ left: at.x, top: at.y, transform: `scale(${1 / zoom}) translate(-50%, calc(-100% - 12px))` }} aria-label={t.arrow}>
    <ColorMenu icon={<Palette size={14}/>} label={t.color}><Swatches colors={ARROW_COLORS} value={ownColor ?? ''} onPick={color => actions.style(edge.id, { color: color || undefined })} label={color => color ? `${t.color} ${color}` : t.defaultColor} round/></ColorMenu>
    <span className="cm-sep"/>
    <LineStyleButtons dashed={edge.dashed} onPick={dashed => actions.style(edge.id, { dashed })}/>
    <span className="cm-sep"/>
    <button title={t.goToTarget} aria-label={t.goToTarget} onClick={() => actions.goTo(edge.id)}><Crosshair size={13}/></button>
    <button title={t.deleteItem} aria-label={t.deleteItem} onClick={() => actions.remove(edge.id)}><Trash2 size={13}/></button>
  </div>;
}

/** Resize handles of a selected image, Miro-style: corners keep the aspect ratio (Shift frees it), sides stretch one dimension. */
export const IMAGE_HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
export type ImageHandle = (typeof IMAGE_HANDLES)[number];
export type ImageActions = { originalSize: (id: string) => void; remove: (id: string) => void };

function ImageViewBase({ id, src, x, y, w, h, selected, toolbarZoom, actions }: { id: string; src: string; x: number; y: number; w: number; h: number; selected: boolean; toolbarZoom: number | null; actions: ImageActions }) {
  const t = useT();
  const scale = toolbarZoom ? { transform: `scale(${1 / toolbarZoom})` } : undefined;
  return <div className={`cm-image${selected ? ' selected' : ''}`} data-image-id={id} style={{ left: x, top: y, width: w, height: h, ...(toolbarZoom !== null ? { zIndex: 7 } : {}) }} aria-label={t.image}>
    <img src={src} alt="" draggable={false}/>
    {toolbarZoom !== null && <>
      {IMAGE_HANDLES.map(handle => <span key={handle} className={`cm-image-handle ${handle}${handle.length === 2 ? ' corner' : ''}`} data-image-id={id} data-handle={handle} style={scale}/>)}
      <div className="cm-float-bar cm-image-toolbar" style={{ transform: `scale(${1 / toolbarZoom})`, marginBottom: 14 / toolbarZoom }}>
        <button title={t.originalSize} aria-label={t.originalSize} onClick={() => actions.originalSize(id)}><Maximize size={13}/></button>
        <button title={t.deleteItem} aria-label={t.deleteItem} onClick={() => actions.remove(id)}><Trash2 size={13}/></button>
      </div>
    </>}
  </div>;
}
export const ImageView = memo(ImageViewBase);

export function Legend() {
  const t = useT();
  return <details className="legend cm-legend"><summary>{t.legendAndTips}</summary><ul>
    {(['unchanged', 'newCall', 'newMethod', 'modified'] as const).map(category => <li key={category}><svg width="46" height="14" aria-hidden="true"><line x1="6" y1="7" x2="36" y2="7" stroke={EDGE_COLOR[category]} strokeWidth="2.2"/><circle cx="6" cy="7" r="4" fill={category === 'newCall' ? '#0e151f' : EDGE_COLOR[category]} stroke={EDGE_COLOR[category]} strokeWidth="2"/><path d="M 36 2 L 44 7 L 36 12 Z" fill={EDGE_COLOR[category]}/></svg>{category === 'unchanged' ? t.legendFlowCall : category === 'newCall' ? t.legendNewCall : category === 'newMethod' ? t.legendNewMethod : t.legendModified}</li>)}
    <li><svg width="46" height="14" aria-hidden="true"><line x1="6" y1="7" x2="36" y2="7" stroke={EDGE_COLOR.unchanged} strokeWidth="2" strokeDasharray="6 4"/><path d="M 36 2 L 44 7 L 36 12 Z" fill={EDGE_COLOR.unchanged}/></svg>{t.legendContextRef}</li>
    <li><svg width="46" height="14" aria-hidden="true"><line x1="6" y1="7" x2="36" y2="7" stroke={RELATION_COLOR.inherits} strokeWidth="2"/><path d="M 36 2 L 44 7 L 36 12 Z" fill="#0e151f" stroke={RELATION_COLOR.inherits} strokeWidth="1.6"/></svg>{t.legendInherits}</li>
    <li><svg width="46" height="14" aria-hidden="true"><line x1="6" y1="7" x2="36" y2="7" stroke={RELATION_COLOR.owns} strokeWidth="2"/><path d="M 36 2 L 44 7 L 36 12 Z" fill={RELATION_COLOR.owns}/></svg>{t.legendOwns}</li>
    <li><svg width="46" height="14" aria-hidden="true"><line x1="6" y1="7" x2="36" y2="7" stroke={EDGE_COLOR.custom} strokeWidth="2.2"/><path d="M 36 2 L 44 7 L 36 12 Z" fill={EDGE_COLOR.custom}/></svg>{t.legendCustomArrow}</li>
  </ul><div className="cm-legend-head">{t.tips}</div><ul className="cm-tips">{t.boardTip.split(' · ').map(tip => <li key={tip}>{tip}</li>)}</ul></details>;
}
