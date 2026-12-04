import { it, expect } from 'vitest';
import { sanitizeCanvas, pruneAssets, emptyCanvas } from '../apps/web/src/codeMapModel';

const png = { mime: 'image/png', w: 4, h: 2, data: 'iVBORw0KGgo=' };

it('keeps valid pictures, drops unsafe assets and placements without pixels', () => {
  const canvas = sanitizeCanvas({
    assets: { a: png, svg: { ...png, mime: 'image/svg+xml' }, bad: { ...png, data: 'not base64!' }, unused: png },
    images: [{ id: 'p1', assetId: 'a', x: 10, y: 20, w: 200, h: 100 }, { id: 'p2', assetId: 'svg', x: 0, y: 0, w: 50, h: 50 }, { id: 'p3', assetId: 'missing', x: 0, y: 0, w: 50, h: 50 }, { id: 'p4', assetId: 'a', x: 0, y: 0, w: 1, h: 1 }]
  });
  expect(canvas.images.map(image => image.id)).toEqual(['p1', 'p4']);
  expect(canvas.images[1]).toMatchObject({ w: 24, h: 24 });
  expect(Object.keys(canvas.assets)).toEqual(['a']);
});

it('keeps text styles and arrows to pictures, and drops arrows that start at a picture', () => {
  const canvas = sanitizeCanvas({
    edits: { c: { highlights: [{ id: 'a', keys: ['a1'], start: 0, end: 2, color: '#fff' }, { id: 'b', keys: ['a1'], start: 0, end: 2, color: '', kind: 'bold' }, { id: 'c', keys: ['a1'], start: 0, end: 2, color: '#f00', kind: 'underline' }, { id: 'd', keys: ['a1'], start: 0, end: 2, color: '', kind: 'blink' }] } },
    customEdges: [{ id: 'to', from: 'c', fromKeys: ['a1'], fromText: 'x', to: 'pic', toPort: { side: 'n', offset: 0.5 } }, { id: 'old', from: 'pic', fromKeys: [], fromText: '', to: 'c', fromPort: { side: 'w', offset: 0 } }, { id: 'line', from: 'c', fromKeys: ['a1'], fromText: 'x', to: 'd', toKeys: ['c0'], toText: 'y' }]
  });
  expect(canvas.edits.c.highlights?.map(mark => mark.kind)).toEqual([undefined, 'bold', 'underline', undefined]);
  expect(canvas.customEdges.map(edge => edge.id)).toEqual(['to', 'line']);
  expect(canvas.customEdges[0].toPort).toEqual({ side: 'n', offset: 0.5 });
  expect(canvas.customEdges[1]).not.toHaveProperty('toKeys');
});

it('prunes assets no picture uses', () => {
  const canvas = { ...emptyCanvas(), assets: { a: png, b: png }, images: [{ id: 'p', assetId: 'b', x: 0, y: 0, w: 40, h: 20 }] };
  expect(Object.keys(pruneAssets(canvas).assets)).toEqual(['b']);
  const clean = pruneAssets(canvas);
  expect(pruneAssets(clean)).toBe(clean);
});

it('keeps deleted analysis items, arrow styles and card tags, and drops malformed values', () => {
  const canvas = sanitizeCanvas({ deleted: ['c-a', 'e-b', 'c-a', 7], edgeStyles: { e1: { color: '#c49bff', dashed: true, extra: 1 }, e2: { dashed: 'yes' } }, edits: { c1: { border: 'dashed', tags: ['  Important ', '', 'CHANGED'] }, c2: { border: 'wavy' } } });
  expect(canvas.deleted).toEqual(['c-a', 'e-b']);
  expect(canvas.edgeStyles).toEqual({ e1: { color: '#c49bff', dashed: true }, e2: {} });
  expect(canvas.edits.c1.tags).toEqual(['Important', 'CHANGED']);
  expect(canvas.edits.c1.border).toBe('dashed');
  expect(canvas.edits.c2).not.toHaveProperty('tags');
  expect(canvas.edits.c2).not.toHaveProperty('border');
});
