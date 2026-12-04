import { useEffect, useState, type RefObject } from 'react';

const CURSOR_KEY = 'code-lens.cursor';
export type CursorSettings = { custom: boolean; outline: string; fill: string };
export const DEFAULT_CURSOR: CursorSettings = { custom: true, outline: '#ff5fa2', fill: '#17131f' };

const isHex = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);

export function loadCursor(): CursorSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(CURSOR_KEY) ?? 'null') as Partial<CursorSettings> | null;
    if (raw) return { custom: raw.custom !== false, outline: isHex(raw.outline) ? raw.outline : DEFAULT_CURSOR.outline, fill: isHex(raw.fill) ? raw.fill : DEFAULT_CURSOR.fill };
  } catch { /* storage blocked or corrupt: use the default */ }
  return DEFAULT_CURSOR;
}
export function saveCursor(cursor: CursorSettings) {
  try { localStorage.setItem(CURSOR_KEY, JSON.stringify(cursor)); } catch { /* storage blocked: the choice lasts for this page only */ }
}

/** The pointer as an SVG data URL: a small rounded dart whose tip is the hot spot. */
export function cursorImage({ outline, fill }: Pick<CursorSettings, 'outline' | 'fill'>) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 22 22"><path d="M3 2.2 18.6 8.6C19.4 9 19.3 10 18.5 10.3L12.3 12.1C12.1 12.2 11.9 12.4 11.8 12.6L9.9 18.8C9.6 19.6 8.6 19.7 8.2 18.9Z" fill="${fill}" stroke="${outline}" stroke-width="1.7" stroke-linejoin="round"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** Stylesheet rules read these variables; without them every rule falls back to the browser's own cursors. */
export function applyCursor(cursor: CursorSettings) {
  const root = document.documentElement;
  if (!cursor.custom) { root.style.removeProperty('--cl-cursor'); root.style.removeProperty('--cl-pointer'); delete root.dataset.cursor; return; }
  const image = `url("${cursorImage(cursor)}") 3 2`;
  root.style.setProperty('--cl-cursor', `${image}, default`);
  root.style.setProperty('--cl-pointer', `${image}, pointer`);
  root.dataset.cursor = 'custom';
}

/** Closes a popover when the pointer goes down outside `root`. */
export function useDismiss(root: RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) close(); };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [open]);
}

/** How usage counts (CodeLens) are shown; off by default because they are a text search, not compiler facts. */
export type RefsMode = 'off' | 'popover' | 'peek' | 'trace';
const REFS_KEY = 'code-lens.refs', REFS_EVENT = 'code-lens-refs';
export function loadRefsMode(): RefsMode {
  try { const value = localStorage.getItem(REFS_KEY); if (value === 'popover' || value === 'peek' || value === 'trace') return value; } catch { /* storage blocked */ }
  return 'off';
}
export function saveRefsMode(mode: RefsMode) {
  try { localStorage.setItem(REFS_KEY, mode); } catch { /* storage blocked: the choice lasts for this page only */ }
  window.dispatchEvent(new CustomEvent(REFS_EVENT, { detail: mode }));
}
/** The current usage-count mode, following changes made in the settings menu. */
export function useRefsMode(): RefsMode {
  const [mode, setMode] = useState<RefsMode>(loadRefsMode);
  useEffect(() => { const on = (event: Event) => setMode((event as CustomEvent<RefsMode>).detail); window.addEventListener(REFS_EVENT, on); return () => window.removeEventListener(REFS_EVENT, on); }, []);
  return mode;
}
