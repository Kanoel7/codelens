// Saved boards: the boards folder of the Code Lens data directory (written by show_board since 0.3.0). Opening a saved
// board needs no drafts, no Git and no rebuild. Only plain `<id>.codelens.json` files directly inside that folder are
// read (no links, no other paths), and a board is validated before it is shown. The model only ever gets the minimum
// needed for an explicit search: title, project name, local date and the stable id of a few candidates.
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { loadBoardFile, parseBoardJson, validateBoard, type CodeLensBoard } from '@code-lens/report-schema';

/** Stable id of a saved board = its file name without `.codelens.json` (plain characters only). */
export const SAVED_ID = /^[A-Za-z0-9_-]{1,100}$/;
const SAVED_FILE = /^([A-Za-z0-9_-]{1,100})\.codelens\.json$/;
const MAX_BYTES = 20_000_000;
const MAX_SCAN = 500;
export type SavedEntry = { id: string; title: string; project: string; createdAt: string };

/** Plain regular file directly inside `dir` (no symlink, no escape through links). */
async function safeFile(dir: string, name: string) {
  const folder = await realpath(dir).catch(() => null);
  if (!folder) return null;
  const path = join(folder, name);
  const info = await lstat(path).catch(() => null);
  if (!info || info.isSymbolicLink() || !info.isFile() || info.size > MAX_BYTES) return null;
  if (dirname(await realpath(path).catch(() => '')) !== folder) return null;
  return { path, mtime: info.mtime };
}

/** Light index of saved boards (title, project, time). Broken files are skipped; full validation happens on open. */
export async function listSaved(dir: string): Promise<SavedEntry[]> {
  const names = (await readdir(dir).catch(() => [] as string[])).filter(name => SAVED_FILE.test(name)).slice(0, MAX_SCAN);
  const entries: SavedEntry[] = [];
  for (const name of names) {
    const file = await safeFile(dir, name);
    if (!file) continue;
    try {
      const data = JSON.parse(await readFile(file.path, 'utf8')) as { title?: unknown; createdAt?: unknown; analysis?: { repository?: { name?: unknown } }; repository?: { name?: unknown } };
      const title = typeof data.title === 'string' ? data.title.slice(0, 300) : '';
      const created = typeof data.createdAt === 'string' && !Number.isNaN(Date.parse(data.createdAt)) ? new Date(data.createdAt).toISOString() : file.mtime.toISOString();
      const project = data.analysis?.repository?.name ?? data.repository?.name;
      if (title) entries.push({ id: SAVED_FILE.exec(name)![1], title, project: typeof project === 'string' ? project.slice(0, 120) : '', createdAt: created });
    } catch { /* not JSON: not a board */ }
  }
  return entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** The validated board with this id, or null (unknown id, not a plain file, or the board fails validation). */
export async function openSaved(dir: string, id: string): Promise<CodeLensBoard | null> {
  if (!SAVED_ID.test(id)) return null;
  const file = await safeFile(dir, `${id}.codelens.json`);
  if (!file) return null;
  try { return await validateBoard((await loadBoardFile(parseBoardJson(await readFile(file.path, 'utf8')))).board); } catch { return null; }
}

/** Local calendar day (YYYY-MM-DD) of an instant in an IANA time zone. */
export const localDay = (iso: string | Date, timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
export const localTime = (iso: string, timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)).replace(',', '');
export function validTimeZone(zone: string) { try { new Intl.DateTimeFormat('en-CA', { timeZone: zone }); return true; } catch { return false; } }
/** `today`, `yesterday` or `YYYY-MM-DD` → the local day it names, or undefined when it is none of these. */
export function dayOf(day: string, timeZone: string, now = new Date()): string | undefined {
  const value = day.trim().toLowerCase();
  if (value === 'today') return localDay(now, timeZone);
  if (value === 'yesterday') {
    // The local day before today's local day (robust across DST: step back from local noon).
    const [y, m, d] = localDay(now, timeZone).split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d - 1, 12)).toISOString().slice(0, 10);
  }
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;
}

const norm = (text: string) => text.normalize('NFKC').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Words that only say "a board" in a request (EN/RU), not what it is about. */
const FILLER = new Set(['code', 'lens', 'board', 'boards', 'map', 'the', 'a', 'an', 'of', 'about', 'for', 'on', 'my', 'our', 'show', 'open', 'saved', 'with',
  'доска', 'доску', 'доски', 'досок', 'карта', 'карту', 'про', 'о', 'об', 'по', 'для', 'мою', 'мои', 'моих', 'мой', 'наш', 'покажи', 'открой', 'сохраненную']);
/** Request words that name the board; Russian/English inflection is tolerated by comparing word stems. */
export const queryWords = (query: string) => norm(query).split(' ').filter(word => word.length >= 2 && !FILLER.has(word));
const stem = (word: string) => (word.length > 5 ? word.slice(0, word.length - 2) : word.length > 3 ? word.slice(0, word.length - 1) : word);
/** How many request words occur in the title (word stems). */
export function score(title: string, words: string[]) {
  const titleWords = norm(title).split(' ');
  return words.filter(word => titleWords.some(part => part.startsWith(stem(word)) || stem(part) === stem(word))).length;
}

/**
 * Names that say nothing about the change ("My changes", "Board", a date or an id). The agent names the board after
 * the behaviour it shows instead; a name the user gave explicitly is kept as long as it says something.
 */
export function genericTitle(title: string) {
  const plain = norm(title).replace(/\b\d[\d ]*\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (!plain || /^[0-9a-f]{8,}$/i.test(plain.replace(/ /g, ''))) return true;
  const generic = new Set(['changes', 'my changes', 'code changes', 'my code changes', 'git changes', 'working changes', 'staged changes', 'diff', 'git diff', 'board', 'my board', 'new board', 'untitled', 'untitled board', 'code lens board', 'code lens', 'code map', 'board of my changes', 'code lens board of my changes', 'wip', 'test', 'update', 'changes board',
    'изменения', 'мои изменения', 'правки', 'мои правки', 'доска', 'новая доска', 'доска изменений', 'доска моих изменений', 'карта кода']);
  return generic.has(plain) || generic.has(plain.replace(/^code lens /, ''));
}
