// Synthetic Git repository and a scripted "agent" for the Code Lens board tests. Everything is created under a
// temporary folder whose name has spaces and Cyrillic letters; no real project is touched.
// The scripted agent follows the packaged recipe (get_board_recipe / skills/code-lens): it reads Before with
// `git show HEAD:<path>` and After from the working file, captures whole method bodies with exact start lines, finds
// the exact call lines, and writes compact analysis JSON into the Code Lens drafts folder. Nothing is hard-coded
// about line numbers: they are read from the real files.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const MARKERS = { body: 'CL_BODY_MARKER_Z5', comment: 'CL_COMMENT_MARKER_Q8', note: 'CL_NOTE_MARKER_W3 discount applies above 100' };
const NUL = process.platform === 'win32' ? 'NUL' : '/dev/null';
/** First Git on PATH that this process can start (some PATH entries may hold executables that fail with EPERM). */
const GIT = (() => {
  const sep = process.platform === 'win32' ? ';' : ':', name = process.platform === 'win32' ? 'git.exe' : 'git';
  for (const dir of (process.env.PATH ?? process.env.Path ?? '').split(sep).filter(Boolean)) {
    const candidate = join(dir, name);
    if (!existsSync(candidate)) continue;
    try { execFileSync(candidate, ['--version'], { stdio: 'ignore' }); return candidate; } catch { /* try the next */ }
  }
  return 'git';
})();
export const git = (cwd: string, ...args: string[]) => execFileSync(GIT, ['-c', 'core.autocrlf=false', '-c', 'user.name=Code Lens Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=' + NUL, '--no-optional-locks', ...args], { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: NUL, GIT_CONFIG_NOSYSTEM: '1' } });

export function tempBase(label: string) {
  // Outside this checkout: a folder inside it would belong to the Code Lens repository itself.
  const base = resolve(process.env.CODE_LENS_TEST_TMP ?? join(tmpdir(), 'code-lens-test-fixtures'));
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, `${label} Проект с пробелом-`));
}

const CART_BEFORE = `export class Cart {
  items: number[] = [];

  total(): number {
    return this.items.reduce((sum, price) => sum + price, 0);
  }

  checkout(): string {
    const amount = this.total();
    return 'paid ' + amount;
  }
}
`;
const CART_AFTER = `export class Cart {
  items: number[] = [];

  total(): number {
    return this.items.reduce((sum, price) => sum + price, 0);
  }

  discount(amount: number): number {
    // ${MARKERS.comment} synthetic comment
    return amount > 100 ? amount * 0.9 : amount;
  }

  checkout(): string {
    const amount = this.discount(this.total());
    return '${MARKERS.body} paid ' + amount;
  }
}
`;

/** One commit, then uncommitted working changes: Cart.checkout modified, Cart.discount added, Cart.total unchanged. */
export function changedRepo(label = 'shop') {
  const dir = tempBase(label);
  git(dir, 'init', '-q', '-b', 'main');
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src', 'cart.ts'), CART_BEFORE);
  writeFileSync(join(dir, 'README.md'), '# Synthetic shop\n');
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'initial');
  writeFileSync(join(dir, 'src', 'cart.ts'), CART_AFTER);
  return dir;
}

/** Whole method (signature line to its closing brace) with its 1-based start line, or null when absent. */
function method(text: string, name: string) {
  const lines = text.split('\n');
  const start = lines.findIndex(line => new RegExp(`^\\s+${name}\\(.*\\{\\s*$`).test(line));
  if (start < 0) return null;
  let depth = 0;
  for (let i = start; i < lines.length; i++) {
    depth += (lines[i].match(/\{/g) ?? []).length - (lines[i].match(/\}/g) ?? []).length;
    if (depth === 0) return { sourceText: lines.slice(start, i + 1).join('\n'), startLine: start + 1 };
  }
  return null;
}
const lineOf = (m: { sourceText: string; startLine: number }, needle: string) => m.startLine + m.sourceText.split('\n').findIndex(line => line.includes(needle));

/** The scripted agent: analysis of the working changes of `repo`, written as `<draftsDir>/<fileName>`. */
export function agentWritesAnalysis(repo: string, draftsDir: string, fileName = 'cart-changes.json') {
  const path = 'src/cart.ts';
  const before = git(repo, 'show', `HEAD:${path}`);
  const after = readFileSync(join(repo, path), 'utf8');
  const head = git(repo, 'rev-parse', 'HEAD').trim();
  const m = (name: string) => ({ before: method(before, name), after: method(after, name) });
  const checkout = m('checkout'), total = m('total'), discount = m('discount');
  const entry = (id: string, name: string, sides: ReturnType<typeof m>) => ({ id, qualifiedName: `Cart::${name}()`, signature: (sides.after ?? sides.before)!.sourceText.split('\n')[0].trim(), filePath: path, before: sides.before, after: sides.after, ...(sides.before ? {} : { beforeStatus: 'absent' }) });
  const analysis = {
    title: 'Cart discount (synthetic working changes)',
    strategy: 'forensic',
    repository: { name: 'synthetic-shop', branch: 'main', scope: 'working', baseCommit: head, targetCommit: null },
    task: { status: 'not_provided' },
    agentContext: { handoffStatus: 'unavailable', agentEvents: [], decisions: [], reviewFindings: [] },
    files: [{ path, language: 'typescript', classNames: ['Cart'] }],
    methods: [entry('checkout', 'checkout', checkout), entry('total', 'total', total), entry('discount', 'discount', discount)],
    codeMap: { frames: [{
      id: 'f-checkout', title: 'Checkout applies a discount', summary: 'checkout() now passes the total through the new discount().', entryMethodId: 'checkout',
      limitations: ['Synthetic test repository.'],
      cards: [
        { id: 'c-checkout', methodId: 'checkout', role: 'flow', className: 'Cart' },
        { id: 'c-discount', methodId: 'discount', role: 'flow', className: 'Cart' },
        { id: 'c-total', methodId: 'total', role: 'context', className: 'Cart', roleReason: 'Sum the discount is applied to' },
      ],
      edges: [
        { id: 'e-before-total', side: 'before', from: 'c-checkout', to: 'c-total', callsiteLine: lineOf(checkout.before!, 'this.total('), kind: 'call', changeKind: 'modified', epistemicStatus: 'source_resolved' },
        { id: 'e-after-discount', side: 'after', from: 'c-checkout', to: 'c-discount', callsiteLine: lineOf(checkout.after!, 'this.discount('), kind: 'call', changeKind: 'added', epistemicStatus: 'source_resolved' },
        { id: 'e-after-total', side: 'after', from: 'c-checkout', to: 'c-total', callsiteLine: lineOf(checkout.after!, 'this.total('), kind: 'call', changeKind: 'modified', epistemicStatus: 'source_resolved' },
      ],
      notes: [{ id: 'n1', cardId: 'c-discount', side: 'after', line: lineOf(discount.after!, 'return amount'), text: MARKERS.note, color: 'yellow' }],
      sections: [{ id: 's1', cardId: 'c-discount', title: 'NEW: discount above 100', open: true, color: 'green', after: { start: discount.after!.startLine, end: discount.after!.startLine + discount.after!.sourceText.split('\n').length - 1 } }],
    }] },
  };
  mkdirSync(draftsDir, { recursive: true });
  writeFileSync(join(draftsDir, fileName), JSON.stringify(analysis, null, 2));
  return { fileName, analysis };
}

/** Every non-trivial captured source line and every note: none of it may reach the model. */
export function secretsOf(analysis: { methods: Array<{ before: { sourceText: string } | null; after: { sourceText: string } | null }>; codeMap: { frames: Array<{ notes: Array<{ text: string }> }> } }) {
  const lines = analysis.methods.flatMap(item => [item.before, item.after]).flatMap(side => side ? side.sourceText.split('\n') : []).map(line => line.trim()).filter(line => line.length >= 12);
  return [...new Set([...Object.values(MARKERS), ...lines, ...analysis.codeMap.frames.flatMap(frame => frame.notes.map(note => note.text))])];
}

/** Snapshot of the repository (working files and .git) to prove nothing changed. */
export function repoFingerprint(dir: string) {
  const hash = createHash('sha256');
  const walk = (path: string) => {
    for (const name of readdirSync(path).sort()) {
      const full = join(path, name), info = statSync(full);
      if (info.isDirectory()) { hash.update(`d:${full}`); walk(full); }
      else { hash.update(`f:${full}:${info.size}:${info.mtimeMs}`); hash.update(readFileSync(full)); }
    }
  };
  walk(dir);
  return hash.digest('hex');
}
