// Code Map view of the Code Lens MCP App, its local browser fallback, and the offline viewer for own boards.
// Host mode (inside Claude/Codex): the host pushes the show_code_map result; the view asks the app-only tool
// `code_lens_board_view` for the synthetic board (view id from `_meta`, or allowlisted board key + view key).
// Offline mode (viewer.html opened from disk, CSP without network): the user picks a .codelens.json by hand; the
// file is read only in this window. Board content is never sent back to the host or the model in any mode.
import { StrictMode, useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode, type RefObject } from 'react';
import { Download, ExternalLink, FolderOpen, Maximize2, Minimize2, Search, X } from 'lucide-react';
import { createRoot } from 'react-dom/client';
import { App as McpApp } from '@modelcontextprotocol/ext-apps';
import { loadBoardFile, parseBoardJson, validateBoard, type CodeLensBoard } from '@code-lens/report-schema';
import { CodeMapView, type FocusRequest, type FocusResult } from './CodeMap';
import { sanitizeCanvas, type Canvas } from './codeMapModel';
import { I18nContext, messages } from './i18n';
import './styles.css';
import './mcpApp.css';

type Mode = 'host' | 'loopback' | 'offline';
type State = { kind: 'loading' } | { kind: 'board'; board: CodeLensBoard; seq: number } | { kind: 'message'; text: string } | { kind: 'pick'; error?: string };
/** What the view may use to ask the server for its board: view id (result `_meta`) or board key + view key. */
type BoardRef = { viewId?: string; board?: string; viewKey?: string };
/** How the model asked to show the map (show_code_map `focus` / `changes`); applied only inside the view. */
type ViewRequest = { focus?: string; changes?: 'after' | 'before' };
const CONNECT_TIMEOUT_MS = 10_000;
const MAX_FILE = 50_000_000;
/** Interface strings of this view: the one English collection of the app (no language choice, host locale ignored). */
const m = messages.mcp;
/**
 * Distinct, privacy-safe statuses: codes, field NAMES and host error text only, never board content or argument values.
 * CL-1 no host connection · CL-2 no tool result · CL-3 result names no board · CL-4 host rejected the view's tool call ·
 * CL-5 server refused (expired/unauthorised) · CL-6 board failed validation in the view.
 */
const failure = m.failure;
const hostError = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/[A-Za-z0-9_-]{24,}/g, '…').slice(0, 160);
const viewKey = () => document.querySelector('meta[name="code-lens-view-key"]')?.getAttribute('content') ?? undefined;
const boardKey = (value: unknown) => (typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : undefined);
const asRequest = (value: unknown): ViewRequest => {
  const raw = (value ?? {}) as { focus?: unknown; changes?: unknown };
  return { ...(typeof raw.focus === 'string' && raw.focus.trim() ? { focus: raw.focus.trim().slice(0, 120) } : {}), ...(raw.changes === 'before' || raw.changes === 'after' ? { changes: raw.changes } : {}) };
};
/** Structured part of a tool result: structuredContent, or content text that is JSON (hosts that stringify it). */
function structuredOf(result: { structuredContent?: unknown; content?: unknown }): Record<string, unknown> | undefined {
  if (result.structuredContent && typeof result.structuredContent === 'object') return result.structuredContent as Record<string, unknown>;
  for (const block of Array.isArray(result.content) ? result.content : []) {
    const text = (block as { type?: string; text?: unknown }).type === 'text' ? (block as { text?: unknown }).text : undefined;
    if (typeof text !== 'string' || !text.trimStart().startsWith('{')) continue;
    try { return JSON.parse(text) as Record<string, unknown>; } catch { /* not JSON */ }
  }
  return undefined;
}
const modeOf = (): Mode => /^\/v\/[A-Za-z0-9_-]+\/$/.test(location.pathname) && location.hostname === '127.0.0.1' ? 'loopback' : window.parent === window ? 'offline' : 'host';
const fileName = (title: string) => `${title.replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'board'}.codelens.json`;
function download(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })), a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function useBoardSource(mode: Mode) {
  const [state, setState] = useState<State>(mode === 'offline' ? { kind: 'pick' } : { kind: 'loading' });
  const [app, setApp] = useState<McpApp | null>(null);
  const [ref, setRef] = useState<BoardRef | null>(null);
  const [request, setRequest] = useState<ViewRequest>({});
  const [displayMode, setDisplayMode] = useState<string | undefined>();
  const seq = useRef(0);
  const show = useCallback(async (value: unknown) => {
    if (!globalThis.crypto?.subtle) { setState({ kind: 'message', text: failure('CL-6', m.notSecure, m.noCrypto) }); return; }
    try { setState({ kind: 'board', board: await validateBoard(value), seq: ++seq.current }); } catch (error) { setState({ kind: 'message', text: failure('CL-6', m.invalidBoard, error instanceof Error ? error.name : undefined) }); }
  }, []);
  useEffect(() => {
    // Local browser fallback served by the MCP server on 127.0.0.1: the synthetic board sits next to the page.
    if (mode === 'loopback') {
      fetch('board.json', { cache: 'no-store' }).then(response => response.ok ? response.json() : Promise.reject()).then(show, () => setState({ kind: 'message', text: m.linkExpired }));
      return;
    }
    if (mode === 'offline') return;
    const mcp = new McpApp({ name: 'code-lens-view', version: '0.7.0' });
    let settled = false;
    let inputBoard: string | undefined;
    /** Asks the server for the board: view id first (spec path), then allowlisted board key + view key (no `_meta`). */
    const fetchBoard = async (candidates: BoardRef[]) => {
      settled = true;
      let lastRefusal = false;
      for (const candidate of candidates) {
        let result;
        try { result = await mcp.callServerTool({ name: 'code_lens_board_view', arguments: candidate }); }
        catch (error) { setState({ kind: 'message', text: failure('CL-4', m.hostBlocked, m.appReply(hostError(error))) }); return; }
        if (result.isError) { lastRefusal = true; continue; }
        setRef(candidate);
        await show((result.structuredContent as { board?: unknown } | undefined)?.board);
        return;
      }
      setState({ kind: 'message', text: lastRefusal ? failure('CL-5', m.refused, m.askAgain) : failure('CL-3', m.noBoardRef) });
    };
    const timer = window.setTimeout(() => {
      if (settled) return;
      const key = viewKey();
      if (inputBoard && key) void fetchBoard([{ board: inputBoard, viewKey: key }]);
      else setState({ kind: 'message', text: failure('CL-2', m.noToolResult, inputBoard ? m.argsNoKey : undefined) });
    }, CONNECT_TIMEOUT_MS);
    mcp.ontoolinput = params => {
      const args = (params as { arguments?: Record<string, unknown> }).arguments;
      inputBoard = boardKey(args?.board) ?? inputBoard;
      const asked = asRequest(args);
      if (Object.keys(asked).length) setRequest(asked);
    };
    mcp.ontoolresult = async params => {
      const result = params as { _meta?: Record<string, unknown>; isError?: boolean; structuredContent?: unknown; content?: unknown };
      const structured = structuredOf(result);
      // A refused show_board / show_code_map: the reason is in the chat answer (for the agent to fix), not repeated here.
      if (result.isError) { settled = true; setState({ kind: 'message', text: m.boardNotOpened }); return; }
      const asked = asRequest(structured?.request);
      if (Object.keys(asked).length) setRequest(asked);
      const id = (result._meta?.['code-lens/view'] as { viewId?: unknown } | undefined)?.viewId;
      const board = boardKey(structured?.board) ?? inputBoard;
      const key = viewKey();
      const candidates: BoardRef[] = [];
      if (typeof id === 'string') candidates.push({ viewId: id });
      if (board && key) candidates.push({ board, viewKey: key });
      if (candidates.length) { await fetchBoard(candidates); return; }
      settled = true;
      setState({ kind: 'message', text: failure('CL-3', m.resultWithoutRef, m.resultFields(Object.keys(result).sort().join(', '), !!inputBoard, !!key)) });
    };
    mcp.onhostcontextchanged = context => { if (context.displayMode) setDisplayMode(context.displayMode); };
    mcp.connect().then(() => { setApp(mcp); setDisplayMode(mcp.getHostContext()?.displayMode); }, error => { settled = true; setState({ kind: 'message', text: failure('CL-1', m.notConnected, m.quoted(hostError(error))) }); });
    return () => { window.clearTimeout(timer); void mcp.close?.(); };
  }, [mode, show]);

  /** Offline mode: the file the user picked is read and validated here; nothing is sent anywhere. */
  const openFile = async (file: File) => {
    try {
      if (file.size > MAX_FILE) throw new Error('size');
      const { board } = await loadBoardFile(parseBoardJson(await file.text()));
      setState({ kind: 'board', board: await validateBoard(board), seq: ++seq.current });
    } catch (error) {
      setState({ kind: 'pick', error: m.fileNotOpened(error instanceof Error && error.message === 'size' ? m.fileTooLarge : m.notABoard) });
    }
  };
  return { state, app, ref, request, displayMode, openFile, pickAnother: () => setState({ kind: 'pick' }) };
}

function Picker({ error, onFile }: { error?: string; onFile: (file: File) => void }) {
  const [dragging, setDragging] = useState(false);
  const drop = (event: DragEvent) => { event.preventDefault(); setDragging(false); const file = event.dataTransfer.files?.[0]; if (file) onFile(file); };
  return <section className={`mcp-picker${dragging ? ' dragging' : ''}`} onDragOver={event => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={drop}>
    <h1>{m.pickTitle}</h1>
    <p>{m.pickBefore}<code>.codelens.json</code>{m.pickAfter}</p>
    <input type="file" accept=".json,.codelens.json" aria-label={m.boardFile} onChange={event => { const file = event.target.files?.[0]; if (file) onFile(file); event.target.value = ''; }}/>
    {error && <p role="alert">{error}</p>}
  </section>;
}

/** A short, visible outcome of a header action (never silent); optional follow-up action. */
type Notice = { text: string; tone?: 'error'; action?: { label: string; run: () => void } };

/** Icon button of the compact header: the name is both tooltip and accessible label; a text label only when there is room. */
function HeaderButton({ label, icon, text, onClick, pressed, buttonRef }: { label: string; icon: ReactNode; text?: string; onClick: () => void; pressed?: boolean; buttonRef?: RefObject<HTMLButtonElement | null> }) {
  return <button ref={buttonRef} type="button" className={`mcp-icon-button${text ? ' with-text' : ''}`} aria-label={label} title={label} aria-pressed={pressed} onClick={onClick}>{icon}{text && <span className="mcp-button-text">{text}</span>}</button>;
}

function View() {
  const [mode] = useState<Mode>(modeOf);
  const { state, app, ref, request, displayMode, openFile, pickAnother } = useBoardSource(mode);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [focus, setFocus] = useState<FocusRequest | null>(null);
  const [found, setFound] = useState<FocusResult | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [dirty, setDirty] = useState(false);
  const canvasRef = useRef<Canvas | null>(null);
  const searchButton = useRef<HTMLButtonElement | null>(null);
  const searchInput = useRef<HTMLInputElement | null>(null);
  const boardSeq = state.kind === 'board' ? state.seq : 0;
  const hasBoard = state.kind === 'board';
  // A requested focus is applied once per loaded board; a new board starts clean.
  useEffect(() => {
    canvasRef.current = null;
    setDirty(false);
    if (boardSeq && request.focus) { setQuery(request.focus); setFound(null); setSearchOpen(true); setFocus(current => ({ query: request.focus!, index: 0, seq: (current?.seq ?? 0) + 1 })); }
  }, [boardSeq, request.focus]);
  const openSearch = useCallback(() => { setSearchOpen(true); window.setTimeout(() => { searchInput.current?.focus(); searchInput.current?.select(); }, 0); }, []);
  const closeSearch = () => { setSearchOpen(false); window.setTimeout(() => searchButton.current?.focus(), 0); };
  // Ctrl+F / Cmd+F reaches the panel only when the host lets the key through; the search icon always works.
  useEffect(() => {
    if (!hasBoard) return;
    const key = (event: KeyboardEvent) => { if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.code === 'KeyF' || event.key.toLowerCase() === 'f')) { event.preventDefault(); openSearch(); } };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [hasBoard, openSearch]);
  const find = () => { const q = query.trim(); if (!q) return; setFocus(current => ({ query: q, index: current && current.query === q ? current.index + 1 : 0, seq: (current?.seq ?? 0) + 1 })); };

  /** Fallback: the Code Lens server asks the system to open the same local link (only the board this view shows). */
  const openViaCodeLens = async () => {
    if (!app || !ref) return;
    try {
      const result = await app.callServerTool({ name: 'code_lens_open_in_browser', arguments: ref });
      setNotice(result.isError ? { tone: 'error', text: m.viaCodeLensExpired } : { text: m.viaCodeLensAsked });
    } catch (error) { setNotice({ tone: 'error', text: m.appBlockedRequest(hostError(error)) }); }
  };
  const viaCodeLens = { label: m.openThroughCodeLens, run: () => void openViaCodeLens() };
  /**
   * "Open board in browser": the board shown here, on 127.0.0.1, in one click. The host opens the link when it supports
   * that (its own consent rules apply); a refusal is shown, with an explicit second way through Code Lens. Hosts without
   * link support go through Code Lens directly. Unsaved edits and the camera are not carried over.
   */
  const openInBrowser = async () => {
    if (!app || !ref) return;
    if (!app.getHostCapabilities()?.openLinks) { await openViaCodeLens(); return; }
    let url: string | undefined;
    try {
      const link = await app.callServerTool({ name: 'code_lens_browser_link', arguments: ref });
      if (link.isError) { setNotice({ tone: 'error', text: m.showingExpired }); return; }
      url = (link.structuredContent as { url?: unknown } | undefined)?.url as string | undefined;
    } catch (error) { setNotice({ tone: 'error', text: m.appBlockedRequest(hostError(error)) }); return; }
    if (typeof url !== 'string') { setNotice({ tone: 'error', text: m.noLink }); return; }
    try {
      const opened = await app.openLink({ url });
      setNotice(opened.isError
        ? { tone: 'error', text: m.linkRefused, action: viaCodeLens }
        : { text: m.linkOpening(dirty), action: viaCodeLens });
    } catch (error) { setNotice({ tone: 'error', text: m.linkFailed(hostError(error)), action: viaCodeLens }); }
  };
  const fullscreen = displayMode === 'fullscreen';
  const expand = async () => {
    if (!app) return;
    try { await app.requestDisplayMode({ mode: fullscreen ? 'inline' : 'fullscreen' }); }
    catch { setNotice({ tone: 'error', text: fullscreen ? m.noInline : m.noFullscreen }); }
  };
  const saveCopy = () => { if (state.kind === 'board') download(fileName(state.board.title), { ...state.board, canvas: canvasRef.current ?? state.board.canvas }); };
  const title = state.kind === 'board' ? state.board.title : mode === 'offline' ? m.offlineViewer : 'Code Map';
  const unsavedHint = mode === 'offline' ? m.unsavedOffline : m.unsavedHost;

  return <I18nContext.Provider value={messages}><div className="app mcp-view">
    <header className="mcp-header">
      <span className="mcp-brand" title="Code Lens" aria-hidden="true">◎</span>
      <h1 className="mcp-title" title={title}>{title}</h1>
      {hasBoard && dirty && <span className="mcp-dirty" role="note" tabIndex={0} title={unsavedHint} aria-label={unsavedHint}><span className="mcp-dot" aria-hidden="true"/><span className="mcp-dirty-text">{m.notSaved}</span></span>}
      {hasBoard && <HeaderButton buttonRef={searchButton} label={m.findMethod} icon={<Search size={16}/>} pressed={searchOpen} onClick={() => (searchOpen ? closeSearch() : openSearch())}/>}
      {hasBoard && mode === 'offline' && <>
        <HeaderButton label={m.saveCopy} icon={<Download size={16}/>} text={m.saveCopy} onClick={saveCopy}/>
        <HeaderButton label={m.openAnother} icon={<FolderOpen size={16}/>} onClick={pickAnother}/>
      </>}
      {hasBoard && mode === 'loopback' && <HeaderButton label={m.saveBoard} icon={<Download size={16}/>} onClick={saveCopy}/>}
      {app && ref && hasBoard && <HeaderButton label={m.openInBrowser} icon={<ExternalLink size={16}/>} onClick={() => void openInBrowser()}/>}
      {app && <HeaderButton label={fullscreen ? m.collapse : m.expand} icon={fullscreen ? <Minimize2 size={16}/> : <Maximize2 size={16}/>} text={fullscreen ? m.collapse : m.expand} onClick={() => void expand()}/>}
    </header>
    <div className="mcp-stage">
      {state.kind === 'board'
        ? <CodeMapView key={state.seq} analysis={state.board.analysis} initialCanvas={sanitizeCanvas(state.board.canvas)} onCanvasChange={canvas => { canvasRef.current = canvas; setDirty(true); }} initialShowChanges={request.changes !== 'before'} focus={focus} onFocusResult={setFound}/>
        : state.kind === 'pick' ? <Picker error={state.error} onFile={file => void openFile(file)}/>
        : <p role="status" style={{ padding: 24 }}>{state.kind === 'loading' ? m.loading : state.text}</p>}
      {/* Find widget over the board (VS Code style): opening it never moves the board. No <form>: hosts sandbox the view without allow-forms. */}
      {hasBoard && searchOpen && <div className="mcp-find" role="search">
        <Search size={14} aria-hidden="true"/>
        <input ref={searchInput} type="search" aria-label={m.findLabel} placeholder={m.findPlaceholder} value={query} onChange={event => setQuery(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); find(); } else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeSearch(); } }}/>
        <span className="mcp-find-result" aria-live="polite">{found ? (found.total ? `${found.index + 1}/${found.total}` : m.notFound) : ''}</span>
        <button type="button" className="mcp-icon-button small" aria-label={m.closeSearch} title={m.closeSearchEsc} onClick={closeSearch}><X size={14}/></button>
      </div>}
      {notice && <div className={`mcp-notice${notice.tone === 'error' ? ' error' : ''}`} role="status">
        <span>{notice.text}</span>
        {notice.action && <button type="button" className="mcp-link-button" onClick={() => { const run = notice.action!.run; setNotice(null); run(); }}>{notice.action.label}</button>}
        <button type="button" className="mcp-icon-button small" aria-label={m.hideMessage} title={m.hide} onClick={() => setNotice(null)}><X size={14}/></button>
      </div>}
    </div>
  </div></I18nContext.Provider>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><View/></StrictMode>);
