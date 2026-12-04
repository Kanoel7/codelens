import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { validateBoard, loadBoardFile, parseBoardJson } from '../packages/report-schema/src/index';

const read = (path: string) => async () => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const fixture = read('../fixtures/boards/shop-availability.fixture.codelens.json');
const boardV2 = read('../fixtures/legacy/shop-availability.board-2.0.fixture.codelens.json');
const reportV1 = read('../fixtures/legacy/shop-availability.report-1.2.fixture.codelens.json');

describe('board file', () => {
  it('validates the Git-backed fixture and its cross references', async () => {
    const board = await validateBoard(await fixture());
    expect(board).toMatchObject({ format: 'code-lens-board', formatVersion: '3.0.0' });
    expect(Object.keys(board.analysis.views)).toEqual(['codeMap']);
    expect(board.analysis.shared.sourceBlobs.find(blob => blob.id === 'blob-market-before')?.sourceText).toContain('return true;');
    expect(board.analysis.shared.sourceBlobs.find(blob => blob.id === 'blob-market-after')?.sourceText).toContain('Market != nullptr && IsMarketOpen();');
  });
  it('validates sections against the lines of their own card', async () => {
    const board = await validateBoard(await fixture());
    expect(board.analysis.views.codeMap?.sections.map(section => section.id)).toEqual(['s-market', 's-no-market']);
    const foreign = await fixture();
    foreign.analysis.views.codeMap.sections[0].after.startRef = 'call-open-after';
    await expect(validateBoard(foreign)).rejects.toThrow(/Section s-market: after lines are not after lines of its card/);
    const reversed = await fixture();
    const section = reversed.analysis.views.codeMap.sections[1];
    [section.after.startRef, section.after.endRef] = [section.after.endRef, section.after.startRef];
    await expect(validateBoard(reversed)).rejects.toThrow(/Section s-no-market: after range ends before it starts/);
  });
  it('keeps the canvas and future view namespaces through a round trip', async () => {
    const input = await fixture();
    input.analysis.views.futureMode = { schemaVersion: '10.0.0', opaque: { a: [1, 'source'] } };
    input.canvas = { positions: { 'c-update': { x: 10, y: 20 } }, customFrames: [{ id: 'f1', title: 'Mine', x: 0, y: 0, w: 400, h: 300 }] };
    const first = await validateBoard(input);
    const second = await validateBoard(parseBoardJson(JSON.stringify(first)));
    expect(second.analysis.views.futureMode).toEqual(input.analysis.views.futureMode);
    expect(second.canvas).toEqual(input.canvas);
  });
  it('rejects tampered source and broken method versions', async () => {
    const input = await fixture();
    input.analysis.shared.sourceBlobs[0].sourceText += '\nmalicious';
    await expect(validateBoard(input)).rejects.toThrow(/SHA-256 mismatch/);
    const second = await fixture();
    second.analysis.shared.methods[0].newVersionId = second.analysis.shared.methods[1].newVersionId;
    await expect(validateBoard(second)).rejects.toThrow(/bad version reference/);
  });
  it('rejects unsupported major, unsafe paths and polluting keys', async () => {
    const input = await fixture(); input.formatVersion = '4.0.0';
    await expect(validateBoard(input)).rejects.toThrow(/Unsupported board format version/);
    const second = await fixture(); second.analysis.shared.files[0].relativePath = '../secrets.txt';
    await expect(validateBoard(second)).rejects.toThrow(/Unsafe relative path/);
    const third = await fixture(); third.analysis.views['../future'] = { schemaVersion: '1.0.0' };
    await expect(validateBoard(third)).rejects.toThrow(/Unsafe view namespace/);
    const fourth = await fixture(); fourth.canvas = JSON.parse('{"__proto__":{"polluted":true}}');
    await expect(validateBoard(fourth)).rejects.toThrow(/Unsafe JSON key/);
  });
});

describe('code map frames', () => {
  it('validates frames, cards, callsite edges and notes of the fixture', async () => {
    const map = (await validateBoard(await fixture())).analysis.views.codeMap!;
    expect(map.frames.map(frame => frame.id)).toEqual(['shop-frame']);
    expect(map.cards.every(card => card.frameId === 'shop-frame')).toBe(true);
    expect(map.cards.find(card => card.id === 'c-open')?.methodChange).toBe('added');
    expect(map.cards.find(card => card.id === 'c-shop-class')?.role).toBe('context');
    expect(map.edges.filter(edge => edge.side === 'after')).toHaveLength(6);
  });
  it('rejects a methodChange that contradicts captured versions', async () => {
    const input = await fixture();
    input.analysis.views.codeMap.cards.find((card: { id: string }) => card.id === 'c-open').methodChange = 'unchanged';
    await expect(validateBoard(input)).rejects.toThrow(/methodChange unchanged contradicts/);
  });
  it('rejects an edge whose callsite is not a line of the caller card', async () => {
    const input = await fixture();
    input.analysis.views.codeMap.edges.find((edge: { id: string }) => edge.id === 'e-open-after').callsiteRef = 'call-market-after';
    await expect(validateBoard(input)).rejects.toThrow(/callsite is not a after line of the caller card/);
  });
  it('rejects a card in an unknown frame and an entry card outside its frame', async () => {
    const input = await fixture();
    input.analysis.views.codeMap.cards[0].frameId = 'nope';
    await expect(validateBoard(input)).rejects.toThrow(/unknown frame/);
    const second = await fixture();
    second.analysis.views.codeMap.frames.push({ id: 'other', title: 'Other', summary: '', entryCardId: 'c-handle', limitations: [] });
    await expect(validateBoard(second)).rejects.toThrow(/Frame other: entry card outside the frame/);
  });
});

describe('migration', () => {
  it('drops the Sequence view of a 2.x board and keeps its canvas and Code Map', async () => {
    const input = await boardV2();
    input.canvas = { notes: [{ id: 'n', x: 1, y: 2, text: 'kept' }] };
    const { board, legacy } = await loadBoardFile(input);
    expect(legacy?.kind).toBe('board-2');
    expect(board.formatVersion).toBe('3.0.0');
    expect(board.analysis.views).not.toHaveProperty('sequenceDiagram');
    expect(board.analysis.views.codeMap?.frames[0]).not.toHaveProperty('flowId');
    expect(board.analysis.views.codeMap?.cards).toEqual(input.analysis.views.codeMap.cards);
    expect(board.canvas).toEqual(input.canvas);
  });
  it('turns a 1.x report into a board whose old boards become frames', async () => {
    const { board, legacy } = await loadBoardFile(await reportV1());
    expect(legacy?.kind).toBe('report');
    expect(board.boardId).toBe('shop-availability-fixture');
    expect(board.analysis.views.codeMap?.frames.map(frame => frame.id)).toEqual(['shop-board']);
    expect(board.analysis.views.codeMap?.cards.every(card => card.frameId === 'shop-board')).toBe(true);
    expect(board.analysis.views).not.toHaveProperty('sequenceDiagram');
  });
  it('unwraps a legacy bundle and hands back its overlay', async () => {
    const report = await reportV1();
    const { board, legacy } = await loadBoardFile({ format: 'code-lens-bundle', formatVersion: '1.0.0', report, overlay: { format: 'code-lens-board-overlay', boards: { 'shop-board': { notes: [{ id: 'n', x: 1, y: 2, text: 'kept' }] } } } });
    expect(legacy?.kind).toBe('bundle');
    expect((legacy?.overlay as any).boards['shop-board'].notes[0].text).toBe('kept');
    expect(board.analysis.shared.sourceBlobs).toHaveLength(report.shared.sourceBlobs.length);
  });
  it('rejects files that are neither boards nor legacy reports', async () => {
    await expect(loadBoardFile({ format: 'something-else' })).rejects.toThrow(/Not a Code Lens board file/);
  });
});
