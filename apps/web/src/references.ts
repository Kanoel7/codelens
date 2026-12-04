import type { BoardCard } from './codeMapModel';

/**
 * CodeLens-style usage counts, computed only from the code text already on the board. This is a text search, not a
 * compiler analysis: overloads, shadowing, macros or code outside the board are not understood, so the UI labels the
 * result as approximate text matches and never as a source fact.
 */
export type RefHit = { cardId: string; index: number; number?: number; text: string };
export type RefInfo = { name: string; kind: 'method' | 'type'; hits: RefHit[] };

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const tail = (value: string) => value.split(/::|\./).pop() ?? value;
const IGNORED = new Set(['if', 'for', 'while', 'switch', 'return', 'sizeof', 'new', 'delete', 'main', 'get', 'set', 'Get', 'Set']);

/** The symbol a card defines: a method when its title has a parameter list, otherwise a type named by its title or class. */
export function definitionOf(card: Pick<BoardCard, 'title' | 'className' | 'symbolKind'>): { name: string; kind: 'method' | 'type'; owner: string } | null {
  const title = card.title.trim(), owner = tail(card.className.trim());
  if (card.symbolKind !== 'type' && title.includes('(')) {
    const name = tail(title.replace(/\(.*$/s, '').trim().split(/\s+/).pop() ?? '');
    return name.length > 2 && !IGNORED.has(name) ? { name, kind: 'method', owner: owner || tail(title.replace(/::[^:]*\(.*$/s, '')) } : null;
  }
  const name = tail(title.split(/\s+/).pop() ?? '') || owner;
  return name.length > 2 ? { name, kind: 'type', owner: name } : null;
}

/** For every card that defines a symbol: the lines of the other cards (and of itself, after the signature) that mention it. */
export function computeReferences(cards: BoardCard[]): Map<string, RefInfo> {
  const result = new Map<string, RefInfo>();
  const lines = cards.flatMap(card => card.lines.map((line, index) => ({ card, index, line })).filter(item => item.line.kind !== 'removed'));
  for (const card of cards) {
    const def = definitionOf(card); if (!def) continue;
    const pattern = def.kind === 'method' ? new RegExp(`(?:(\\w+)\\s*::\\s*)?\\b${escape(def.name)}\\s*\\(`) : new RegExp(`\\b${escape(def.name)}\\b`);
    let signatureSkipped = false;
    const hits: RefHit[] = [];
    for (const { card: other, index, line } of lines) {
      const match = pattern.exec(line.text); if (!match) continue;
      // The first match inside the defining card is the definition itself.
      if (other === card && !signatureSkipped) { signatureSkipped = true; continue; }
      // `Other::Name(` with another explicit owner is a different method of the same name.
      if (def.kind === 'method' && match[1] && def.owner && match[1] !== def.owner && match[1] !== 'Super' && match[1] !== 'base') continue;
      hits.push({ cardId: other.id, index, number: line.number, text: line.text.trim() });
    }
    result.set(card.id, { name: def.name, kind: def.kind, hits });
  }
  return result;
}
