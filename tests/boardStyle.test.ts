import { it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { validateBoard } from '../packages/report-schema/src/index';
import { CLASS_COLORS, classColors, createBoardBuilder, emptyCanvas, layoutFor, sectionToggles, shortTitle, TONE_COLORS } from '../apps/web/src/codeMapModel';

const fixture = async () => JSON.parse(await readFile(new URL('../fixtures/boards/shop-availability.fixture.codelens.json', import.meta.url), 'utf8'));
const status = (value: string) => value;

it('gives each class its own default colour in the order classes appear', async () => {
  const { analysis } = await validateBoard(await fixture());
  const colors = classColors(analysis);
  expect([...colors.keys()]).toEqual(['UShopWidget', 'UShopSubsystem', 'UTooltipWidget']);
  expect([...colors.values()]).toEqual(CLASS_COLORS.slice(0, 3));
  const { cards } = createBoardBuilder(analysis)('after', true, emptyCanvas(), 8, status);
  expect(cards.find(card => card.id === 'c-handle')?.color).toBe(cards.find(card => card.id === 'c-update')?.color);
  expect(cards.find(card => card.id === 'c-market')?.color).toBe(CLASS_COLORS[1]);
});

it('keeps a colour the user picked, and an explicit empty colour removes the class colour', async () => {
  const { analysis } = await validateBoard(await fixture());
  const canvas = { ...emptyCanvas(), edits: { 'c-handle': { color: '#f19a9f' }, 'c-update': { color: '' } } };
  const { cards } = createBoardBuilder(analysis)('after', true, canvas, 8, status);
  expect(cards.find(card => card.id === 'c-handle')?.color).toBe('#f19a9f');
  expect(cards.find(card => card.id === 'c-update')?.color).toBeUndefined();
});

it('shortens a namespaced qualified name to owner and method', () => {
  expect(shortTitle('game::shop::UShopWidget::Update(int a)')).toBe('UShopWidget::Update(int a)');
  expect(shortTitle('Acme.Shop.Widget.Update()')).toBe('Widget.Update()');
  expect(shortTitle('UShopWidget::Update()')).toBe('UShopWidget::Update()');
});

it('turns analysis sections into the toggle lists a card starts with, until the user has their own', async () => {
  const { analysis } = await validateBoard(await fixture());
  const presets = sectionToggles(analysis).get('c-update')!;
  expect(presets.map(toggle => [toggle.title, toggle.collapsed, toggle.color])).toEqual([['Market built → shop available', false, TONE_COLORS.blue], ['NEW: no Market → button off, hint to build one', true, TONE_COLORS.green]]);
  const build = createBoardBuilder(analysis);
  const after = build('after', true, emptyCanvas(), 8, status).cards.find(card => card.id === 'c-update')!;
  expect(after.toggles.map(t => [t.toggle.id, after.lines[t.start].text.trim(), after.lines[t.end].text.trim()])).toEqual([['s-market', 'if (bHasMarket)', '}'], ['s-no-market', 'else', '}']]);
  // The NEW section exists only on After; Before shows the old two lines as the first section.
  const before = build('before', false, emptyCanvas(), 8, status).cards.find(card => card.id === 'c-update')!;
  expect(before.toggles.map(t => [t.toggle.id, t.end - t.start + 1])).toEqual([['s-market', 2]]);
  const own = build('after', true, { ...emptyCanvas(), edits: { 'c-update': { toggles: [] } } }, 8, status).cards.find(card => card.id === 'c-update')!;
  expect(own.toggles).toEqual([]);
});

it('lays a callee out to the right of and below its caller, with frame room for the limitations', async () => {
  const { analysis } = await validateBoard(await fixture());
  const { positions, frames } = layoutFor(analysis, 8, status);
  expect(positions['c-update'].x).toBeGreaterThan(positions['c-handle'].x);
  expect(positions['c-update'].y).toBeGreaterThanOrEqual(positions['c-handle'].y);
  expect(positions['c-market'].x).toBeGreaterThan(positions['c-update'].x);
  const plain = structuredClone(analysis); plain.views.codeMap!.frames[0].limitations = [];
  expect(frames['shop-frame'].h).toBeGreaterThan(layoutFor(plain, 8, status).frames['shop-frame'].h);
});
