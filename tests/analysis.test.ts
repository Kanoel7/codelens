import { it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { buildBoardFromAnalysis } from '../packages/analysis/src/index';

/** Compact analysis input rebuilt from the fixture board: files, full method bodies and the fixture's frame. */
const compactFromFixture = async () => {
  const { analysis: fixture } = JSON.parse(await readFile(new URL('../fixtures/boards/shop-availability.fixture.codelens.json', import.meta.url), 'utf8'));
  const shared = fixture.shared, map = fixture.views.codeMap;
  const fileOf = (fileId: string) => shared.files.find((file: any) => file.fileId === fileId).relativePath;
  const lineOf = (refId: string) => shared.sourceRefs.find((ref: any) => ref.id === refId);
  return {
    boardId: 'compact-shop-test', createdAt: '2026-11-03T00:00:00Z', strategy: 'forensic',
    repository: { name: 'synthetic-shop', branch: 'fixture', scope: 'commit-range', baseCommit: fixture.snapshot.baseCommit, targetCommit: fixture.snapshot.targetCommit },
    files: shared.files.map((file: any) => ({ path: file.relativePath, language: file.language, classNames: file.classNames, oldHash: file.oldHash, newHash: file.newHash })),
    methods: shared.methods.map((method: any) => {
      const version = (side: string) => shared.methodVersions.find((item: any) => item.methodId === method.id && item.side === side);
      const capture = (side: string) => { const v = version(side), blob = shared.sourceBlobs.find((item: any) => item.id === v.sourceBlobId); return blob ? { sourceText: blob.sourceText, startLine: v.range.startLine } : null; };
      return { id: method.id, qualifiedName: method.qualifiedName, signature: method.signature, filePath: fileOf(method.implementationFileId), before: capture('before'), after: capture('after'), beforeStatus: version('before').sourceStatus === 'absent' ? 'absent' : undefined };
    }),
    codeMap: { frames: map.frames.map((frame: any) => ({ id: frame.id, title: frame.title, summary: frame.summary, entryCardId: frame.entryCardId,
      cards: map.cards.map((card: any) => ({ id: card.id, methodId: card.symbolId, kind: card.symbolKind, role: card.role, className: card.className, roleReason: card.roleReason })),
      edges: map.edges.map((edge: any) => ({ id: edge.id, side: edge.side, from: edge.fromCardId, to: edge.toCardId, callsiteLine: lineOf(edge.callsiteRef).startLine, kind: edge.kind, changeKind: edge.changeKind, epistemicStatus: edge.epistemicStatus })),
      notes: map.notes.map((note: any) => ({ id: note.id, cardId: note.cardId, ...(note.anchorRef ? { side: lineOf(note.anchorRef).side, line: lineOf(note.anchorRef).startLine } : {}), text: note.text })) })) }
  };
};

it('packages compact evidence into one board with full immutable before/after source', async () => {
  const board = await buildBoardFromAnalysis(await compactFromFixture());
  expect(board).toMatchObject({ format: 'code-lens-board', formatVersion: '3.0.0', boardId: 'compact-shop-test', title: 'Shop availability', canvas: {} });
  expect(Object.keys(board.analysis.views)).toEqual(['codeMap']);
  expect(board.analysis.shared.sourceBlobs.find(blob => blob.id === 'blob-market-after')?.sourceText).toContain('Market != nullptr');
});

it('hashes Code Map callsite anchors and computes card change from captured versions', async () => {
  const map = (await buildBoardFromAnalysis(await compactFromFixture())).analysis.views.codeMap!;
  expect(map.cards.find(card => card.id === 'c-open')?.methodChange).toBe('added');
  expect(map.cards.find(card => card.id === 'c-tooltip')?.methodChange).toBe('unchanged');
  expect(map.cards.find(card => card.id === 'c-market')?.methodChange).toBe('modified');
  expect(map.frames[0]).toEqual({ id: 'shop-frame', title: 'Shop availability', summary: expect.any(String), entryCardId: 'c-handle', limitations: [] });
  expect(map.notes.find(note => note.id === 'n-branch')?.anchorRef).toBe('cm-note-n-branch');
});

it('never classifies an existing method as added when Before source was simply not captured', async () => {
  const analysis = await compactFromFixture();
  const market = analysis.methods.find((method: any) => method.id === 'market');
  market.before = null; market.beforeStatus = undefined;
  analysis.codeMap.frames[0].edges = analysis.codeMap.frames[0].edges.filter((edge: any) => edge.side === 'after');
  const board = await buildBoardFromAnalysis(analysis);
  expect(board.analysis.shared.methodVersions.find(version => version.id === 'market-before')?.sourceStatus).toBe('unresolved');
  expect(board.analysis.views.codeMap?.cards.find(card => card.id === 'c-market')?.methodChange).toBe('unknown');
});

it('derives the frame entry from entryMethodId and rejects a source-resolved call line that does not name the callee', async () => {
  const compact = await compactFromFixture();
  const cards = [{ id: 'a', methodId: 'update', role: 'flow', className: 'U' }, { id: 'c', methodId: 'open', role: 'flow', className: 'U' }];
  const board = await buildBoardFromAnalysis({ ...compact, codeMap: { frames: [{ id: 'f', title: 'Open', entryMethodId: 'open', cards }] } });
  expect(board.analysis.views.codeMap?.frames[0].entryCardId).toBe('c');
  await expect(buildBoardFromAnalysis({ ...compact, codeMap: { frames: [{ id: 'f', title: 'Shop', cards, edges: [{ id: 'e', side: 'after', from: 'a', to: 'c', callsiteLine: 12, epistemicStatus: 'source_resolved' }] }] } })).rejects.toThrow(/does not name IsMarketOpen/);
});

it('still reads the pre-2.0 `boards` name and ignores pre-3.0 `flows`', async () => {
  const compact = await compactFromFixture();
  const board = await buildBoardFromAnalysis({ ...compact, title: 'Shop flows', flows: [{ id: 'old' }], codeMap: { boards: [{ id: 'legacy', title: 'Shop', cards: [{ id: 'c-update', methodId: 'update', role: 'flow', className: 'UShopWidget' }] }] } });
  expect(board.title).toBe('Shop flows');
  expect(board.analysis.views.codeMap?.frames.map(frame => frame.id)).toEqual(['legacy']);
});

it('turns sections and note colours into hashed line refs inside the card', async () => {
  const compact = await compactFromFixture();
  const frame = compact.codeMap.frames[0];
  frame.notes[0].color = 'pink';
  frame.sections = [{ id: 's1', cardId: 'c-update', title: 'Market check', open: true, color: 'blue', after: { start: 13, end: 17 }, before: { start: 11, end: 12 } }, { id: 's2', cardId: 'c-update', title: 'Else', after: { start: 18, end: 22 } }];
  const map = (await buildBoardFromAnalysis(compact)).analysis.views.codeMap!;
  expect(map.notes[0].color).toBe('pink');
  expect(map.sections).toEqual([
    { id: 's1', cardId: 'c-update', title: 'Market check', collapsed: false, color: 'blue', before: { startRef: 'cm-sec-s1-before-start', endRef: 'cm-sec-s1-before-end' }, after: { startRef: 'cm-sec-s1-after-start', endRef: 'cm-sec-s1-after-end' } },
    { id: 's2', cardId: 'c-update', title: 'Else', collapsed: true, before: null, after: { startRef: 'cm-sec-s2-after-start', endRef: 'cm-sec-s2-after-end' } }
  ]);
  frame.sections = [{ id: 's3', cardId: 'c-update', title: 'Outside', after: { start: 13, end: 40 } }];
  await expect(buildBoardFromAnalysis(compact)).rejects.toThrow(/outside captured update/);
  frame.sections = [{ id: 's4', cardId: 'c-update', title: 'Nothing' }];
  await expect(buildBoardFromAnalysis(compact)).rejects.toThrow(/no lines on either side/);
});

/** A JavaScript module with plain functions (no class), as an agent captures it from a real diff. */
const moduleAnalysis = (className?: string) => {
  const before = 'function checkout(items) {\n  return total(items);\n}';
  const after = 'function checkout(items) {\n  const t = total(items);\n  return t > 100 ? discount(t) : t;\n}';
  return {
    title: 'Checkout discount above 100', repository: { name: 'live-cart' },
    files: [{ path: 'src/cart.js', language: 'javascript' }],
    methods: [{ id: 'checkout', qualifiedName: 'checkout', signature: 'checkout(items)', filePath: 'src/cart.js', before: { sourceText: before, startLine: 5 }, after: { sourceText: after, startLine: 5 } }],
    codeMap: { frames: [{ id: 'f', title: 'Checkout', cards: [{ id: 'c-checkout', methodId: 'checkout', role: 'flow', ...(className === undefined ? {} : { className }) }], edges: [] }] },
  };
};

it('a card of a function without a class needs no className: it is grouped by the file name without extension', async () => {
  const board = await buildBoardFromAnalysis(moduleAnalysis());
  expect(board.analysis.views.codeMap!.cards[0].className).toBe('cart');
  expect(board.analysis.views.codeMap!.cards[0].methodChange).toBe('modified');
  const blank = await buildBoardFromAnalysis(moduleAnalysis('  '));
  expect(blank.analysis.views.codeMap!.cards[0].className).toBe('cart');
});

it('an explicit className is kept as before', async () => {
  const board = await buildBoardFromAnalysis(moduleAnalysis('CartService'));
  expect(board.analysis.views.codeMap!.cards[0].className).toBe('CartService');
  const input = await compactFromFixture();
  const fixture = await buildBoardFromAnalysis(input);
  const given = Object.fromEntries(input.codeMap.frames[0].cards.map((card: { id: string; className: string }) => [card.id, card.className]));
  expect(Object.keys(given).length).toBeGreaterThan(1);
  for (const card of fixture.analysis.views.codeMap!.cards) expect(card.className).toBe(given[card.id]);
});
