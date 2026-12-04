import { it, expect } from 'vitest';
import { computeReferences, definitionOf } from '../apps/web/src/references';
import type { BoardCard } from '../apps/web/src/codeMapModel';

const card = (id: string, title: string, className: string, code: string, symbolKind: 'method' | 'type' = 'method') =>
  ({ id, title, className, symbolKind, lines: code.split('\n').map((text, i) => ({ text, kind: 'context', number: i + 1, keys: [`c${i}`] })) }) as unknown as BoardCard;

it('counts text matches of a method and a type on the board, never the definition itself', () => {
  const cards = [
    card('a', 'UShop::Open()', 'UShop', 'void UShop::Open()\n{\n    Refresh();\n}'),
    card('b', 'UShop::Refresh()', 'UShop', 'void UShop::Refresh()\n{\n    UOther::Refresh();\n    FMarket Market;\n}'),
    card('c', 'FMarket', 'FMarket', 'struct FMarket\n{\n};', 'type')
  ];
  const refs = computeReferences(cards);
  expect(refs.get('b')?.hits.map(hit => [hit.cardId, hit.index])).toEqual([['a', 2]]);
  expect(refs.get('c')?.hits.map(hit => hit.text)).toEqual(['FMarket Market;']);
  expect(refs.get('a')?.hits).toEqual([]);
  expect(definitionOf({ title: 'Untitled', className: '', symbolKind: 'method' })?.kind).toBe('type');
});

