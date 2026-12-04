// Tiny table-driven syntax highlighter. Add a language by adding an entry to LANGUAGES; aliases map report `files[].language` values.
export type TokenKind = 'plain' | 'keyword' | 'type' | 'string' | 'number' | 'comment' | 'preprocessor' | 'function' | 'macro';
export type Token = { kind: TokenKind; text: string };

type LanguageDef = { label: string; aliases: string[]; keywords: string[]; types: string[]; lineComment: string[]; blockComment?: [string, string]; preprocessor?: boolean; typePattern?: RegExp; macroPattern?: RegExp };

const cppKeywords = 'alignas alignof and auto break case catch class const constexpr const_cast continue co_await co_return co_yield decltype default delete do dynamic_cast else enum explicit export extern false final for friend goto if inline mutable namespace new noexcept not nullptr operator or override private protected public register reinterpret_cast return sizeof static static_assert static_cast struct switch template this thread_local throw true try typedef typeid typename union using virtual volatile while';
const cppTypes = 'bool char char8_t char16_t char32_t double float int long short signed unsigned void wchar_t size_t int8 int16 int32 int64 uint8 uint16 uint32 uint64';
const csKeywords = 'abstract as async await base break case catch checked class const continue default delegate do else enum event explicit extern false finally fixed for foreach get goto if implicit in init interface internal is lock namespace new null operator out override params private protected public readonly record ref return sealed set sizeof stackalloc static struct switch this throw true try typeof unchecked unsafe using value var virtual volatile when where while yield';
const csTypes = 'bool byte char decimal double dynamic float int long nint nuint object sbyte short string uint ulong ushort void';

export const LANGUAGES: Record<string, LanguageDef> = {
  cpp: { label: 'C++', aliases: ['c++', 'c', 'h', 'hpp', 'cc', 'cxx', 'unreal'], keywords: cppKeywords.split(' '), types: cppTypes.split(' '), lineComment: ['//'], blockComment: ['/*', '*/'], preprocessor: true, typePattern: /^[UAFETI][A-Z][A-Za-z0-9_]*[a-z][A-Za-z0-9_]*$/, macroPattern: /^[A-Z][A-Z0-9_]{2,}$/ },
  csharp: { label: 'C#', aliases: ['c#', 'cs'], keywords: csKeywords.split(' '), types: csTypes.split(' '), lineComment: ['//'], blockComment: ['/*', '*/'], preprocessor: true, typePattern: /^[A-Z][A-Za-z0-9_]*$/ },
  typescript: { label: 'TypeScript', aliases: ['ts', 'tsx', 'javascript', 'js', 'jsx'], keywords: 'as async await break case catch class const continue debugger default delete do else enum export extends false finally for from function if implements import in instanceof interface let new null of private protected public readonly return static super switch this throw true try type typeof undefined var void while yield'.split(' '), types: 'any boolean never number object string symbol unknown bigint'.split(' '), lineComment: ['//'], blockComment: ['/*', '*/'], typePattern: /^[A-Z][A-Za-z0-9_]*$/ },
  java: { label: 'Java', aliases: ['kotlin', 'kt'], keywords: 'abstract assert break case catch class const continue default do else enum extends false final finally for if implements import instanceof interface native new null package private protected public return static super switch synchronized this throw throws true try var void volatile while'.split(' '), types: 'boolean byte char double float int long short String'.split(' '), lineComment: ['//'], blockComment: ['/*', '*/'], typePattern: /^[A-Z][A-Za-z0-9_]*$/ },
  python: { label: 'Python', aliases: ['py'], keywords: 'and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return self True try while with yield'.split(' '), types: 'bool bytes dict float int list object set str tuple'.split(' '), lineComment: ['#'], typePattern: /^[A-Z][A-Za-z0-9_]*$/ },
  plain: { label: 'Plain text', aliases: ['text', 'txt'], keywords: [], types: [], lineComment: [] }
};

export function resolveLanguage(name: string | undefined): string {
  const key = (name ?? '').toLowerCase();
  if (LANGUAGES[key]) return key;
  return Object.entries(LANGUAGES).find(([, def]) => def.aliases.includes(key))?.[0] ?? 'plain';
}

const IDENT = /[A-Za-z_][A-Za-z0-9_]*/y, NUMBER = /(?:0[xX][0-9a-fA-F']+|\d[\d']*(?:\.\d+)?(?:[eE][+-]?\d+)?)[uUlLfF]*/y;

/** Highlights whole source so block comments may span lines; returns tokens per line. */
export function highlightLines(lines: string[], language: string): Token[][] {
  const def = LANGUAGES[resolveLanguage(language)];
  const keywords = new Set(def.keywords), types = new Set(def.types);
  let inBlock = false;
  return lines.map(line => {
    const out: Token[] = [];
    const push = (kind: TokenKind, text: string) => { const last = out.at(-1); if (last && last.kind === kind) last.text += text; else out.push({ kind, text }); };
    let i = 0;
    if (!inBlock && def.preprocessor && /^\s*#/.test(line)) return [{ kind: 'preprocessor', text: line }];
    while (i < line.length) {
      if (inBlock) {
        const end = line.indexOf(def.blockComment![1], i);
        if (end < 0) { push('comment', line.slice(i)); i = line.length; } else { push('comment', line.slice(i, end + 2)); i = end + 2; inBlock = false; }
        continue;
      }
      const rest = line.slice(i);
      if (def.lineComment.some(prefix => rest.startsWith(prefix))) { push('comment', rest); break; }
      if (def.blockComment && rest.startsWith(def.blockComment[0])) { inBlock = true; push('comment', def.blockComment[0]); i += def.blockComment[0].length; continue; }
      const ch = line[i];
      if (ch === '"' || ch === "'" || (ch === '`' && def.label === 'TypeScript')) {
        let j = i + 1;
        while (j < line.length && line[j] !== ch) j += line[j] === '\\' ? 2 : 1;
        push('string', line.slice(i, j + 1)); i = j + 1; continue;
      }
      NUMBER.lastIndex = i;
      if (/\d/.test(ch) && NUMBER.test(line)) { push('number', line.slice(i, NUMBER.lastIndex)); i = NUMBER.lastIndex; continue; }
      IDENT.lastIndex = i;
      if (IDENT.test(line)) {
        const word = line.slice(i, IDENT.lastIndex); i = IDENT.lastIndex;
        const next = line.slice(i).match(/^\s*(\(|<)/)?.[1];
        if (keywords.has(word)) push('keyword', word);
        else if (types.has(word)) push('type', word);
        else if (def.macroPattern?.test(word)) push('macro', word);
        else if (next === '(') push('function', word);
        else if (def.typePattern?.test(word)) push('type', word);
        else push('plain', word);
        continue;
      }
      push('plain', ch); i++;
    }
    return out;
  });
}
