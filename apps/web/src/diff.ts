export type DiffLine = { kind: 'context' | 'removed' | 'added'; oldNumber?: number; newNumber?: number; text: string };

/** Unified (git-style) line diff: each hunk lists removed lines first, then added lines. A null side contributes no lines. */
export function unifiedDiff(before: string | null, after: string | null, beforeStart = 1, afterStart = 1): DiffLine[] {
  const a = before === null ? [] : before.replace(/\r\n/g, '\n').split('\n');
  const b = after === null ? [] : after.replace(/\r\n/g, '\n').split('\n');
  const matrix = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) matrix[i][j] = a[i] === b[j] ? matrix[i + 1][j + 1] + 1 : Math.max(matrix[i + 1][j], matrix[i][j + 1]);
  const lines: DiffLine[] = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { lines.push({ kind: 'context', oldNumber: beforeStart + i, newNumber: afterStart + j, text: a[i] }); i++; j++; continue; }
    const removed: DiffLine[] = [], added: DiffLine[] = [];
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) break;
      if (j >= b.length || (i < a.length && matrix[i + 1][j] >= matrix[i][j + 1])) { removed.push({ kind: 'removed', oldNumber: beforeStart + i, text: a[i] }); i++; }
      else { added.push({ kind: 'added', newNumber: afterStart + j, text: b[j] }); j++; }
    }
    lines.push(...removed, ...added);
  }
  return lines;
}
