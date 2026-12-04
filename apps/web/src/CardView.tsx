import { memo, useMemo, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Check, ChevronRight, Eye, ScanSearch, GripVertical, MoreHorizontal, Palette, Pencil, Play, Trash2, Undo2, X } from 'lucide-react';
import { useT, type Messages } from './i18n';
import { highlightLines, LANGUAGES, resolveLanguage, type Token } from './highlight';
import { LANE_STEP, SEAM_H, type BoardCard, type CardFields, type ResolvedToggle, type Toggle, type MarkKind } from './codeMapModel';
import { ACCENTS, ColorMenu, LineStyleButtons, Swatches } from './boardParts';

export type Draft = { id: string; fields: CardFields; code: string; initialCode: string; isNew: boolean; tags: string; initialTags: string };
export type TagKind = 'entry' | 'context' | 'newMethod' | 'modified' | 'removed' | 'tag';
export type Tag = { label: string; kind: TagKind };

/** The chips a card shows by default, from the analysis: entry, context/type, and how the method changed. */
export function defaultTags(card: BoardCard, isEntry: boolean, t: Messages): Tag[] {
  const tags: Tag[] = [];
  if (isEntry) tags.push({ label: t.entry, kind: 'entry' });
  if (card.role === 'context') tags.push({ label: t.roleContext, kind: 'context' });
  if (card.symbolKind === 'type') tags.push({ label: t.typeBadge, kind: 'context' });
  if (card.change === 'added') tags.push({ label: t.newMethodBadge, kind: 'newMethod' });
  else if (card.change === 'removed') tags.push({ label: t.removedBadge, kind: 'removed' });
  else if (card.change === 'modified') tags.push({ label: t.changedBadge, kind: 'modified' });
  return tags;
}
/**
 * Chip names of the former Russian interface. Boards edited back then may hold them as the user's own tags; they are kept
 * as written (user data) and keep the chip's colour. Not interface strings.
 */
const LEGACY_CHIP_LABELS: ReadonlyArray<readonly [TagKind, string]> = [['entry', 'Точка входа'], ['context', 'КОНТЕКСТ'], ['context', 'ТИП'], ['newMethod', 'НОВЫЙ МЕТОД'], ['modified', 'ИЗМЕНЁН'], ['removed', 'УДАЛЁН']];
/** The user's tags replace the defaults; a tag spelled like a built-in chip (also a former Russian chip name) keeps that chip's colour. */
export function cardTags(card: BoardCard, isEntry: boolean, t: Messages): Tag[] {
  if (!card.edit?.tags) return defaultTags(card, isEntry, t);
  const kinds = new Map<string, TagKind>();
  for (const [kind, label] of [...LEGACY_CHIP_LABELS, ['entry', t.entry], ['context', t.roleContext], ['context', t.typeBadge], ['newMethod', t.newMethodBadge], ['modified', t.changedBadge], ['removed', t.removedBadge]] as const) kinds.set(label.toLowerCase(), kind);
  return card.edit.tags.map(label => ({ label, kind: kinds.get(label.toLowerCase()) ?? 'tag' }));
}
export const joinTags = (tags: Tag[]) => tags.map(tag => tag.label).join(', ');
export const splitTags = (text: string) => text.split(',').map(tag => tag.trim()).filter(Boolean).slice(0, 20);
/** Stable callbacks shared by every card, so a card re-renders only when its own props change. */
export type CardActions = {
  startEdit: (card: BoardCard) => void; commitEdit: () => void; cancelEdit: () => void; restore: (cardId: string) => void; remove: (cardId: string) => void;
  setDraft: (draft: Draft) => void; codeKeys: (event: ReactKeyboardEvent<HTMLElement>) => void; setColor: (cardId: string, color: string) => void; setBorder: (cardId: string, dashed: boolean) => void; unhide: (cardId: string, keys: string[]) => void;
  grip: (event: React.MouseEvent, cardId: string, index: number) => void; connect: (event: ReactPointerEvent, card: BoardCard, index: number) => void;
  toggleCollapsed: (cardId: string, toggle: Toggle) => void; hideToggle: (cardId: string, toggle: Toggle, hidden: boolean) => void; toggleMenu: (event: React.MouseEvent, cardId: string, toggle: Toggle) => void; renameToggle: (cardId: string, toggle: Toggle, title?: string | null) => void;
};

type Mark = { start: number; end: number; color: string; kind?: MarkKind };
/**
 * Splits syntax tokens at mark boundaries and wraps each highlighted run in one marker span, so a highlight is one continuous
 * band from its start to its end. Marks only add a background, an underline or a font style; token colours stay as highlighted.
 */
function paint(tokens: Token[], marks: Mark[]): ReactNode {
  if (!tokens.length) return ' ';
  if (!marks.length) return tokens.map((token, j) => <span key={j} className={`tk-${token.kind}`}>{token.text}</span>);
  const pieces: Array<{ kind: string; text: string; band?: string; underline?: string; bold: boolean; italic: boolean }> = [];
  let pos = 0;
  for (const token of tokens) {
    const cuts = new Set([0, token.text.length]);
    for (const mark of marks) for (const c of [mark.start - pos, mark.end - pos]) if (c > 0 && c < token.text.length) cuts.add(c);
    const sorted = [...cuts].sort((a, b) => a - b);
    for (let k = 0; k < sorted.length - 1; k++) {
      const at = pos + sorted[k], over = marks.filter(m => m.start <= at && m.end > at), last = (kind: MarkKind) => over.filter(m => (m.kind ?? 'highlight') === kind).pop();
      pieces.push({ kind: token.kind, text: token.text.slice(sorted[k], sorted[k + 1]), band: last('highlight')?.color, underline: last('underline')?.color, bold: !!last('bold'), italic: !!last('italic') });
    }
    pos += token.text.length;
  }
  const out: ReactNode[] = [];
  for (let i = 0; i < pieces.length;) {
    const band = pieces[i].band;
    let j = i + 1;
    while (j < pieces.length && pieces[j].band === band) j++;
    const run = pieces.slice(i, j).map((piece, n) => <span key={n} className={`tk-${piece.kind}${piece.underline ? ' mk-u' : ''}${piece.bold ? ' mk-b' : ''}${piece.italic ? ' mk-i' : ''}`} style={piece.underline ? { textDecorationColor: piece.underline } : undefined}>{piece.text}</span>);
    out.push(band ? <span key={i} className="hl" style={{ backgroundColor: `${band}75` }}>{run}</span> : <span key={i}>{run}</span>);
    i = j;
  }
  return out;
}

/** `anchors` is "index:colour,…" — a string, so an unchanged set of callsite lines never re-renders the body. */
const parseAnchors = (value: string) => new Map(value ? value.split(',').map(item => { const [i, c] = item.split(':'); return [Number(i), c] as const; }) : []);

function CodeBody({ card, anchors, renaming, actions, refLines = '', refCurrent = -1 }: { card: BoardCard; anchors: string; renaming: string | null; actions: CardActions; refLines?: string; refCurrent?: number }) {
  const marked = useMemo(() => new Set(refLines ? refLines.split(',').map(Number) : []), [refLines]);
  const t = useT();
  const tokens = useMemo(() => highlightLines(card.lines.map(line => line.text), card.language), [card.lines, card.language]);
  const anchorAt = useMemo(() => parseAnchors(anchors), [anchors]);
  if (card.status) return <div className="cm-body"><div className="cm-line cm-status">{card.status}</div></div>;
  const containing = (index: number) => card.toggles.filter(item => item.start <= index && item.end >= index);
  const guides = (list: ResolvedToggle[], index: number | null) => list.map(item => <i key={item.toggle.id} className={`cm-guide${index === item.end ? ' end' : ''}${index === null ? ' head' : ''}`} style={{ left: item.depth * LANE_STEP + 6, ['--tg' as string]: item.toggle.color || '#6d7f96' }}/>);
  // Diff status of the lines a toggle wraps, so a folded group keeps the same green/red signal as the lines it hides.
  const diffOf = (start: number, end: number) => {
    const slice = card.lines.slice(start, end + 1), added = slice.filter(line => line.kind === 'added').length, removed = slice.filter(line => line.kind === 'removed').length;
    const kind = added === slice.length ? 'added' : removed === slice.length ? 'removed' : added || removed ? 'mixed' : '';
    return { added, removed, kind, label: [added ? `+${added}` : '', removed ? `−${removed}` : ''].filter(Boolean).join(' / ') };
  };
  return <div className="cm-body" style={{ ['--lane' as string]: `${card.lane}px` }}>{card.rows.map(row => {
    if (row.kind === 'seam') {
      // Hidden toggle: a thin seam with a dots pill in the toggle colour where the header starts; a click brings the group back expanded.
      const { toggle, depth, start, end } = row.toggle, diff = diffOf(start, end), tip = t.seamTip(toggle.title || t.toggleTitlePlaceholder, end - start + 1) + (diff.label ? ` · ${diff.label}` : '');
      return <div key={toggle.id} className={`cm-seam${diff.kind ? ` diff-${diff.kind}` : ''}`} data-diff={diff.kind || 'none'} style={{ height: SEAM_H, ['--tg' as string]: toggle.color || '#8b9bb0' }} data-toggle-id={toggle.id} data-tip={tip} aria-label={tip} role="button" tabIndex={0}
        onClick={() => actions.hideToggle(card.id, toggle, false)} onKeyDown={event => { if (event.key === 'Enter') actions.hideToggle(card.id, toggle, false); }}>
        <span className="cm-ln"/>
        <span className="cm-seam-pill" style={{ marginLeft: depth * LANE_STEP }}><i/><i/><i/></span>
        {diff.kind === 'mixed' && <span className="cm-diff-marks" aria-hidden="true">{diff.added > 0 && <i className="a"/>}{diff.removed > 0 && <i className="r"/>}</span>}
        <span className="cm-seam-line"/>
      </div>;
    }
    if (row.kind === 'hidden') return <div key={`h${row.at}`} className="cm-hidden-row">
      <span className="cm-ln"/>
      <button className="cm-unhide" title={t.showHidden} onClick={() => actions.unhide(card.id, row.keys)}><Eye size={12}/> {t.hiddenRow(row.count)}</button>
    </div>;
    if (row.kind === 'toggle') {
      const { toggle, depth, start, end } = row.toggle, outer = card.toggles.filter(item => item !== row.toggle && item.start <= start && item.end >= end), diff = diffOf(start, end);
      return <div key={toggle.id} className={`cm-toggle-row${toggle.collapsed ? ' collapsed' : ''}${diff.kind === 'added' || diff.kind === 'removed' ? ` diff-${diff.kind}` : ''}`} data-diff={diff.kind || 'none'} data-toggle-id={toggle.id}>
        <span className="cm-ln"/>
        <span className="cm-lane">{guides(outer, start)}{!toggle.collapsed && <i className="cm-guide head" style={{ left: depth * LANE_STEP + 6, ['--tg' as string]: toggle.color || '#6d7f96' }}/>}</span>
        <div className="cm-toggle-head" style={{ marginLeft: -(card.lane - depth * LANE_STEP), ['--tg' as string]: toggle.color || '#8b9bb0' }} data-colored={toggle.color ? 'yes' : 'no'} title={t.hideToggleHint} onClickCapture={event => { if (event.altKey) { event.preventDefault(); event.stopPropagation(); actions.hideToggle(card.id, toggle, true); } }}>
          <button className="cm-chevron" aria-label={toggle.collapsed ? t.expandToggle : t.collapseToggle} aria-expanded={!toggle.collapsed} onClick={() => actions.toggleCollapsed(card.id, toggle)}><ChevronRight size={13}/></button>
          {renaming === toggle.id ? <input className="cm-toggle-input" autoFocus defaultValue={toggle.title} placeholder={t.toggleTitlePlaceholder} onBlur={event => actions.renameToggle(card.id, toggle, event.target.value)} onKeyDown={event => { if (event.key === 'Enter') actions.renameToggle(card.id, toggle, event.currentTarget.value); if (event.key === 'Escape') actions.renameToggle(card.id, toggle, null); }}/>
            : <span className="cm-toggle-title" onDoubleClick={() => actions.renameToggle(card.id, toggle)}>{toggle.title || <em>{t.toggleTitlePlaceholder}</em>}</span>}
          {toggle.collapsed && <span className="cm-toggle-count">{t.linesCount(end - start + 1)}{diff.label && <span className="cm-toggle-diff">{diff.added > 0 && <b className="a">+{diff.added}</b>}{diff.removed > 0 && <b className="r">−{diff.removed}</b>}</span>}</span>}
          <button className="cm-toggle-more" aria-label={t.toggleActions} title={t.toggleActions} onClick={event => actions.toggleMenu(event, card.id, toggle)}><MoreHorizontal size={14}/></button>
        </div>
      </div>;
    }
    const i = row.index, line = card.lines[i], anchor = anchorAt.get(i);
    return <div key={i} className={`cm-line ${line.kind}${anchor ? ' callsite' : ''}${marked.has(i) ? ' ref-hit' : ''}${refCurrent === i ? ' ref-current' : ''}`} style={anchor ? { ['--anchor' as string]: anchor } : undefined} data-line={i}>
      <span className="cm-ln">{line.number ?? ''}</span>
      <button className="cm-grip" title={t.lineActions} aria-label={t.lineActions} onClick={event => actions.grip(event, card.id, i)}><GripVertical size={12}/></button>
      {card.lane > 0 && <span className="cm-lane">{guides(containing(i), i)}</span>}
      <span className="cm-sign">{line.kind === 'added' ? '+' : line.kind === 'removed' ? '−' : ''}</span>
      <code>{paint(tokens[i] ?? [], card.highlights.filter(h => h.index === i))}</code>
      <span className="cm-handle" title={t.connectLine} onPointerDown={event => actions.connect(event, card, i)}/>
    </div>;
  })}</div>;
}

/** Usage counts: `refCount` null hides the counter; `refLines` lists marked line indexes ("3,7"); `refCurrent` is the line jumped to. */
export type RefsActions = { show: (cardId: string, x: number, y: number) => void };
type CardProps = { card: BoardCard; x: number; y: number; w: number; isEntry: boolean; selected: boolean; toolbarZoom: number | null; draft: Draft | null; anchors: string; renaming: string | null; actions: CardActions; refCount?: number | null; refLines?: string; refCurrent?: number; refsActions?: RefsActions };

function CardViewBase({ card, x, y, w, isEntry, selected, toolbarZoom, draft, anchors, renaming, actions, refCount = null, refLines = '', refCurrent = -1, refsActions }: CardProps) {
  const t = useT();
  const setField = (patch: Partial<CardFields>) => draft && actions.setDraft({ ...draft, fields: { ...draft.fields, ...patch } });
  const tags = cardTags(card, isEntry, t), dashedBorder = (card.border ?? (card.role === 'context' ? 'dashed' : 'solid')) === 'dashed';
  const colorLabel = (color: string) => color ? `${t.color} ${color}` : t.noColor;
  return <section className={`cm-card role-${card.role} change-${card.change}${isEntry ? ' entry' : ''}${selected ? ' selected' : ''}${draft ? ' editing' : ''}${card.color ? ' colored' : ''}${card.border ? ` border-${card.border}` : ''}`} data-card-id={card.id} style={{ left: x, top: y, width: w, zIndex: draft || toolbarZoom !== null ? 7 : selected ? 3 : 1, ...(card.color ? { ['--accent' as string]: card.color } : {}) }} aria-label={`${card.className} ${card.title}`}>
    {toolbarZoom !== null && !draft && <div className="cm-float-bar cm-card-toolbar" style={{ transform: `scale(${1 / toolbarZoom})` }} aria-label={t.cardColor}>
      <ColorMenu icon={<Palette size={14}/>} label={t.cardColor}><Swatches colors={ACCENTS} value={card.color ?? ''} onPick={color => actions.setColor(card.id, color)} label={colorLabel} round/></ColorMenu>
      <span className="cm-sep"/>
      <LineStyleButtons dashed={dashedBorder} onPick={dashed => actions.setBorder(card.id, dashed)}/>
    </div>}
    {draft ? <header className="cm-card-head editing" data-card-id={card.id}>
      <div className="cm-in-top">
        <input className="cm-in-class" autoFocus={draft.isNew} value={draft.fields.title} placeholder={t.methodPlaceholder} aria-label={t.cardTitle} onChange={event => setField({ title: event.target.value })} onKeyDown={actions.codeKeys}/>
        <input className="cm-in-tags" value={draft.tags} placeholder={t.tagsPlaceholder} aria-label={t.cardTags} title={t.tagsHint} onChange={event => actions.setDraft({ ...draft, tags: event.target.value })} onKeyDown={actions.codeKeys}/>
      </div>
      <div className="cm-sub cm-in-row">
        <input className="cm-in-title" value={draft.fields.className} placeholder={t.classPlaceholder} aria-label={t.cardClass} onChange={event => setField({ className: event.target.value })} onKeyDown={actions.codeKeys}/>
        <input className="cm-in-file" value={draft.fields.file} placeholder={t.filePlaceholder} aria-label={t.cardFile} onChange={event => setField({ file: event.target.value })} onKeyDown={actions.codeKeys}/>
        <select className="cm-in-lang" value={draft.fields.language} aria-label={t.cardLanguage} onChange={event => setField({ language: event.target.value })}>{Object.entries(LANGUAGES).map(([key, def]) => <option key={key} value={key}>{def.label}</option>)}</select>
      </div>
      <div className="cm-card-actions visible">
        {!card.custom && card.edited && <button title={t.restoreCode} aria-label={t.restoreCode} onClick={() => actions.restore(card.id)}><Undo2 size={14}/></button>}
        <button title={t.cancel} aria-label={t.cancel} onClick={actions.cancelEdit}><X size={15}/></button>
        <button className="cm-done" title={t.done} aria-label={t.done} onClick={actions.commitEdit}><Check size={15}/></button>
      </div>
    </header> : <header className="cm-card-head" data-card-id={card.id} title={card.roleReason} onDoubleClick={event => { if (!(event.target as HTMLElement).closest('button')) actions.startEdit(card); }}>
      <div className="cm-class">{card.title || <em className="cm-placeholder">{t.methodPlaceholder}</em>}{tags.map((tag, i) => <span key={i} className={`cm-chip ${tag.kind}`}>{tag.kind === 'entry' && <Play size={9}/>}{tag.kind === 'entry' && ' '}{tag.label}</span>)}</div>
      <div className="cm-sub"><code>{card.className || '—'}</code>{card.file && <span>{card.file}</span>}<span className="cm-lang">{LANGUAGES[resolveLanguage(card.language)].label}</span>
        {card.hiddenCount > 0 && <button className="cm-edited cm-hidden-chip" title={t.showHidden} onClick={() => actions.unhide(card.id, card.edit?.hidden ?? [])}><Eye size={11}/> {t.hiddenLines(card.hiddenCount)}</button>}
        {card.edited && !card.custom && card.hiddenCount === 0 && <span className="cm-edited">{t.editedChip}</span>}</div>
      <div className="cm-card-actions">
        <button title={t.editCard} aria-label={t.editCard} onClick={() => actions.startEdit(card)}><Pencil size={14}/></button>
        {!card.custom && card.edited && <button title={t.restoreCode} aria-label={t.restoreCode} onClick={() => actions.restore(card.id)}><Undo2 size={14}/></button>}
        <button title={t.deleteItem} aria-label={t.deleteItem} onClick={() => actions.remove(card.id)}><Trash2 size={14}/></button>
      </div>
    </header>}
    {draft ? <div className="cm-body"><textarea className="cm-code-edit" autoFocus={!draft.isNew} spellCheck={false} value={draft.code} placeholder={t.codePlaceholder} aria-label={t.cardCode} rows={Math.max(1, draft.code.split('\n').length)} onChange={event => actions.setDraft({ ...draft, code: event.target.value })} onKeyDown={actions.codeKeys}/><div className="cm-edit-hint">{t.editorHint}</div></div>
      : <CodeBody card={card} anchors={anchors} renaming={renaming} actions={actions} refLines={refLines} refCurrent={refCurrent}/>}
    {refCount !== null && !draft && <button className="cm-refs" title={t.refsHonest} onPointerDown={event => event.stopPropagation()} onClick={event => { const r = event.currentTarget.getBoundingClientRect(); refsActions?.show(card.id, r.left + r.width / 2, r.bottom + 6); }}><ScanSearch size={11}/> {t.refsApprox(refCount)}</button>}
  </section>;
}

export const CardView = memo(CardViewBase);
