/** What can be read from code copied in an IDE. The clipboard holds only text, so the file is never known and anything uncertain stays empty. */
export type PastedCode = { className: string; title: string; language: string | null; code: string };

const MAX_LENGTH = 200_000;
const NOT_A_NAME = new Set(['if', 'for', 'foreach', 'while', 'switch', 'catch', 'return', 'sizeof', 'typeof', 'nameof', 'using', 'lock', 'new', 'await', 'void', 'function', 'decltype', 'defined']);

/** Evidence for each language; a weight of 3 is close to proof, 1 is a hint. */
const LANGUAGE_SIGNS: Record<string, Array<[RegExp, number]>> = {
  cpp: [[/\w::~?\w/, 3], [/^\s*#\s*(include|define|pragma|if)/m, 3], [/\bnullptr\b/, 3], [/->\s*\w/, 2], [/\b(UFUNCTION|UPROPERTY|UCLASS|USTRUCT|GENERATED_BODY|TObjectPtr|TArray|FString|TEXT\()/, 3], [/\bstd::/, 3], [/\bconst\s+\w+\s*&/, 2], [/\b\w+\s*[*&]\s+\w+\s*[,)=;]/, 1], [/\bauto\s*[*&]/, 2]],
  csharp: [[/\busing\s+System\b/, 3], [/\b(public|private|protected|internal)\s+(?:(?:static|async|override|virtual|sealed|readonly)\s+)*[\w<>[\],?]+\s+\w+\s*\(/, 2], [/\basync\s+Task\b/, 3], [/\bforeach\s*\([^)]*\bin\b/, 3], [/\bnameof\s*\(/, 3], [/\bvar\s+\w+\s*=/, 1], [/\bstring\b/, 1], [/\w\?\.\w/, 1], [/^\s*\[\w+(\(.*\))?\]\s*$/m, 2]],
  typescript: [[/\b(const|let)\s+\w+\s*[:=]/, 2], [/\bfunction\b/, 2], [/\bexport\s+(default|const|function|class|interface|type)\b/, 3], [/:\s*(string|number|boolean|void)\b/, 2], [/===/, 2], [/\bconsole\.\w+/, 3], [/=>\s*[{(]/, 1]],
  java: [[/@Override\b/, 3], [/\bSystem\.out\b/, 3], [/^\s*import\s+java/m, 3], [/\bString\s+\w+/, 1], [/\bpublic\s+(?:static\s+|final\s+)*(?:class|void)\b/, 1]],
  python: [[/^\s*(async\s+)?def\s+\w+\s*\(.*:\s*$/m, 3], [/^\s*class\s+\w+.*:\s*$/m, 2], [/\bself\b/, 2], [/\belif\b/, 3], [/^\s*(if|for|while|with|try)\b.*:\s*$/m, 1]]
};

function detectLanguage(code: string): string | null {
  let best: string | null = null, bestScore = 0;
  for (const [language, signs] of Object.entries(LANGUAGE_SIGNS)) {
    const score = signs.reduce((sum, [sign, weight]) => sum + (sign.test(code) ? weight : 0), 0);
    if (score > bestScore) { best = language; bestScore = score; }
  }
  return best;
}

/**
 * Removes the shared left margin. A selection that starts at the first token has no indent on its first line, so the
 * first line does not count when it is flush left; the rest is then shifted by its own margin.
 */
function dedent(lines: string[]) {
  const indent = (line: string) => line.length - line.trimStart().length;
  const margin = (list: string[]) => Math.min(...list.filter(line => line.trim()).map(indent), Infinity);
  const shift = margin(indent(lines[0]) === 0 ? lines.slice(1) : lines);
  if (!shift || shift === Infinity) return lines;
  return lines.map((line, i) => i === 0 && indent(line) === 0 ? line : line.slice(Math.min(shift, indent(line))));
}

const looksLikeCode = (text: string) => /[{}]/.test(text) || /;\s*$/m.test(text) || /^\s*((async\s+)?def|class)\s+\w+.*:\s*$/m.test(text);

/** Lines before the declaration: comments, attributes and macros such as UFUNCTION(...), templates and access labels. */
const isPreamble = (line: string) => /^(\/\/|\/\*|\*|#|\[.*\]$|@\w+|[A-Z][A-Z0-9_]{2,}\s*\(.*\)$|template\s*<.*>$|(public|private|protected)\s*:$)/.test(line) || !line;

/** The text of the declaration up to the body or the closing `;`, and which of the two ended it. */
function declaration(lines: string[]) {
  const text = lines.slice(lines.findIndex(line => !isPreamble(line.trim()))).join(' ');
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')') depth--;
    else if (depth === 0 && (text[i] === '{' || text[i] === ';')) return { head: text.slice(0, i), terminator: text[i] };
  }
  return { head: text, terminator: '' };
}

function readSignature(lines: string[]) {
  const none = { className: '', title: '' };
  if (lines.every(line => isPreamble(line.trim()))) return none;
  const { head, terminator } = declaration(lines);
  const python = head.match(/^\s*(?:async\s+)?def\s+(\w+)\s*\(/);
  if (python) return { className: '', title: `${python[1]}()` };
  const paren = head.indexOf('(');
  const type = (paren < 0 ? head : head.slice(0, paren)).match(/\b(?:class|struct|interface|enum)\s+(?:[A-Z][A-Z0-9_]*_API\s+)?(\w+)/);
  if (type) return { className: type[1], title: type[1] };
  const arrow = head.match(/^\s*(?:export\s+)?(?:const|let|var)\s+(\w+)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\(|\w+\s*=>)/);
  if (arrow) return { className: '', title: `${arrow[1]}()` };
  if (paren < 0) return none;
  const before = head.slice(0, paren);
  const found = before.match(/((?:[A-Za-z_]\w*(?:<[^<>()]*>)?::)*~?(?:operator\s*[^\s(]+|[A-Za-z_]\w*))\s*$/);
  if (!found) return none;
  const qualified = found[1].replace(/\s+/g, ''), prefix = before.slice(0, found.index).trim();
  // Statements are not declarations: `DoWork();`, `x = Make();`, `this->Run();`, `if (ready) {`.
  if (NOT_A_NAME.has(qualified) || /(=|->|\.|\breturn)$/.test(prefix) || prefix.includes('=') || (terminator === ';' && !prefix)) return none;
  const parts = qualified.split('::');
  return { className: parts.length > 1 ? parts[parts.length - 2].replace(/<.*>$/, '') : '', title: `${qualified}()` };
}

/** Reads a method copied from an IDE; `null` when the text does not look like code, so stray text on the clipboard creates nothing. */
export function parsePastedCode(text: string): PastedCode | null {
  if (!text.trim() || text.length > MAX_LENGTH) return null;
  const raw = text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n').map(line => line.trimEnd());
  while (raw.length && !raw[0].trim()) raw.shift();
  while (raw.length && !raw[raw.length - 1].trim()) raw.pop();
  const lines = dedent(raw), code = lines.join('\n');
  if (!looksLikeCode(code)) return null;
  return { ...readSignature(lines), language: detectLanguage(code), code };
}
