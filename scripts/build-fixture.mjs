import { readFile, writeFile, mkdir, mkdtemp, cp, rm } from 'node:fs/promises';
import { join, relative, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { BOARD_FORMAT_VERSION, CODE_MAP_SCHEMA_VERSION, classifyMethodChange, validateBoard } from '../packages/report-schema/dist/index.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const sourceRoot = join(root, 'fixtures', 'source-repos', 'shop');
const temp = await mkdtemp(join(tmpdir(), 'code-lens-fixture-'));
const repo = join(temp, 'shop');
const paths = ['Source/UI/ShopWidget.cpp', 'Source/Shop/ShopSubsystem.cpp', 'Source/UI/TooltipWidget.cpp', 'Source/Shop/ShopSubsystem.h'];
const hash = value => createHash('sha256').update(value.replace(/\r\n/g, '\n'), 'utf8').digest('hex');
const run = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: '2026-11-03T00:00:00Z', GIT_COMMITTER_DATE: '2026-11-03T00:00:00Z' } }).trim();
try {
  await mkdir(repo, { recursive: true });
  execFileSync('git', ['init', '-q', repo]);
  run('config', 'user.name', 'Code Lens Fixture'); run('config', 'user.email', 'fixture@example.invalid');
  for (const path of paths) { await mkdir(dirname(join(repo, path)), { recursive: true }); await cp(join(sourceRoot, 'before', path), join(repo, path)); }
  run('add', '.'); run('commit', '-qm', 'Before shop availability');
  const baseCommit = run('rev-parse', 'HEAD');
  for (const path of paths) await cp(join(sourceRoot, 'after', path), join(repo, path));
  run('add', '.'); run('commit', '-qm', 'Check market availability');
  const targetCommit = run('rev-parse', 'HEAD');
  const source = Object.fromEntries(await Promise.all(paths.map(async path => [path, { before: run('show', `${baseCommit}:${path}`) + '\n', after: run('show', `${targetCommit}:${path}`) + '\n' }])));
  const files = paths.map((path, i) => ({ fileId: `file-${i}`, relativePath: path, displayName: path.split('/').at(-1), language: 'cpp', kind: 'implementation', oldPresent: true, newPresent: true, oldHash: hash(source[path].before), newHash: hash(source[path].after), classNames: [path.includes('ShopWidget') ? 'UShopWidget' : path.includes('ShopSubsystem') ? 'UShopSubsystem' : 'UTooltipWidget'], declarationFileIds: [] }));
  const specs = [
    { id: 'handle', qualifiedName: 'UShopWidget::HandleShopOpened()', signature: 'void UShopWidget::HandleShopOpened()', path: paths[0], marker: 'UShopWidget::HandleShopOpened()' },
    { id: 'update', qualifiedName: 'UShopWidget::UpdateButtonState()', signature: 'void UShopWidget::UpdateButtonState()', path: paths[0], marker: 'UShopWidget::UpdateButtonState()' },
    { id: 'market', qualifiedName: 'UShopSubsystem::HasMarket()', signature: 'bool UShopSubsystem::HasMarket() const', path: paths[1], marker: 'UShopSubsystem::HasMarket()' },
    { id: 'open', qualifiedName: 'UShopSubsystem::IsMarketOpen()', signature: 'bool UShopSubsystem::IsMarketOpen() const', path: paths[1], marker: 'UShopSubsystem::IsMarketOpen()', absentBefore: true },
    { id: 'tooltip', qualifiedName: 'UTooltipWidget::SetTooltipText()', signature: 'void UTooltipWidget::SetTooltipText(const FString& InText)', path: paths[2], marker: 'UTooltipWidget::SetTooltipText(' },
    { id: 'shop-class', qualifiedName: 'UShopSubsystem', signature: 'class UShopSubsystem : public UGameInstanceSubsystem', path: paths[3], marker: 'UCLASS()' }
  ];
  function extract(value, marker) {
    const lines = value.split('\n'); const first = lines.findIndex(line => line.includes(marker));
    if (first < 0) throw Error(`Missing ${marker}`);
    let depth = 0, seen = false, last = first;
    for (let i = first; i < lines.length; i++) { for (const ch of lines[i]) { if (ch === '{') { depth++; seen = true; } else if (ch === '}') depth--; } if (seen && depth === 0) { last = i; break; } }
    return { startLine: first + 1, endLine: last + 1, text: lines.slice(first, last + 1).join('\n') };
  }
  const methods = [], methodVersions = [], sourceBlobs = [], sourceRefs = [];
  for (const spec of specs) {
    const fileId = files.find(file => file.relativePath === spec.path).fileId;
    methods.push({ id: spec.id, qualifiedName: spec.qualifiedName, signature: spec.signature, implementationFileId: fileId, declarationFileIds: [], matchStatus: 'exact', oldVersionId: `${spec.id}-before`, newVersionId: `${spec.id}-after`, limitations: [] });
    for (const side of ['before', 'after']) {
      if (side === 'before' && spec.absentBefore) { methodVersions.push({ id: `${spec.id}-${side}`, methodId: spec.id, side, sourceBlobId: null, originalPath: spec.path, range: null, contentHash: null, sourceStatus: 'absent' }); continue; }
      const result = extract(source[spec.path][side], spec.marker), blobId = `blob-${spec.id}-${side}`;
      sourceBlobs.push({ id: blobId, side, fileId, encoding: 'utf-8', lineEnding: 'lf', contentHash: hash(result.text), sourceText: result.text });
      methodVersions.push({ id: `${spec.id}-${side}`, methodId: spec.id, side, sourceBlobId: blobId, originalPath: spec.path, range: { startLine: result.startLine, endLine: result.endLine }, contentHash: hash(result.text), sourceStatus: 'captured' });
      sourceRefs.push({ id: `target-${spec.id}-${side}`, fileId, side, startLine: result.startLine, endLine: result.startLine, contentHash: hash(source[spec.path][side].split('\n')[result.startLine - 1]), symbolId: spec.id });
    }
  }
  function callRef(id, path, side, needle, ordinal = 0, symbolId = 'update') {
    const lines = source[path][side].split('\n'), matching = lines.map((line, i) => line.includes(needle) ? i : -1).filter(i => i >= 0), index = matching[ordinal];
    if (index === undefined) throw Error(`Missing callsite ${needle} ${side}`);
    const ref = { id, fileId: files.find(file => file.relativePath === path).fileId, side, startLine: index + 1, endLine: index + 1, contentHash: hash(lines[index]), symbolId, excerpt: lines[index].trim() };
    sourceRefs.push(ref); return id;
  }
  const widget = paths[0];
  callRef('call-update-before', widget, 'before', 'UpdateButtonState();', 0, 'handle');
  callRef('call-update-after', widget, 'after', 'UpdateButtonState();', 0, 'handle');
  callRef('call-market-after', widget, 'after', 'ShopSubsystem->HasMarket();');
  callRef('branch-market-after', widget, 'after', 'if (bHasMarket)');
  callRef('call-open-after', paths[1], 'after', 'IsMarketOpen();', 0, 'market');
  callRef('call-tooltip-before', widget, 'before', 'TooltipWidget->SetTooltipText(');
  callRef('call-tooltip-market-after', widget, 'after', 'TooltipWidget->SetTooltipText(', 0);
  callRef('call-tooltip-no-market-after', widget, 'after', 'TooltipWidget->SetTooltipText(', 1);
  // Code Map: the same flow as full cards inside one frame, plus the class declaration as supporting context.
  callRef('cm-ref-market-class-after', paths[1], 'after', 'return Market != nullptr', 0, 'market');
  // Sections: named runs of lines that the viewer shows as toggle lists, first and last line on each side.
  callRef('sec-market-after-start', widget, 'after', 'if (bHasMarket)');
  callRef('sec-market-after-end', widget, 'after', '    }', 0);
  callRef('sec-market-before-start', widget, 'before', 'ShopButton->SetIsEnabled(true);');
  callRef('sec-market-before-end', widget, 'before', 'TooltipWidget->SetTooltipText(');
  callRef('sec-no-market-after-start', widget, 'after', '    else');
  callRef('sec-no-market-after-end', widget, 'after', '    }', 1);
  const change = id => classifyMethodChange(methodVersions.find(item => item.id === `${id}-before`), methodVersions.find(item => item.id === `${id}-after`));
  const cards = [
    ['c-handle', 'handle', 'flow', 'UShopWidget'], ['c-update', 'update', 'flow', 'UShopWidget'], ['c-market', 'market', 'flow', 'UShopSubsystem'], ['c-open', 'open', 'flow', 'UShopSubsystem'], ['c-tooltip', 'tooltip', 'flow', 'UTooltipWidget'],
    ['c-shop-class', 'shop-class', 'context', 'UShopSubsystem', 'type', 'Declares the Market member read by HasMarket() and the new IsMarketOpen() declaration.']
  ].map(([id, symbolId, role, className, symbolKind = 'method', roleReason]) => ({ id, frameId: 'shop-frame', symbolId, symbolKind, role, className, methodChange: change(symbolId), ...(roleReason ? { roleReason } : {}) }));
  const edges = [
    ['e-update-before', 'before', 'c-handle', 'c-update', 'call-update-before', 'unchanged'], ['e-tooltip-before', 'before', 'c-update', 'c-tooltip', 'call-tooltip-before', 'modified'],
    ['e-update-after', 'after', 'c-handle', 'c-update', 'call-update-after', 'unchanged'], ['e-market-after', 'after', 'c-update', 'c-market', 'call-market-after', 'added'], ['e-open-after', 'after', 'c-market', 'c-open', 'call-open-after', 'added'],
    ['e-tooltip-market-after', 'after', 'c-update', 'c-tooltip', 'call-tooltip-market-after', 'modified'], ['e-tooltip-no-market-after', 'after', 'c-update', 'c-tooltip', 'call-tooltip-no-market-after', 'added'],
    ['e-market-class-after', 'after', 'c-market', 'c-shop-class', 'cm-ref-market-class-after', 'added', 'reference']
  ].map(([id, side, fromCardId, toCardId, callsiteRef, changeKind, kind = 'call']) => ({ id, side, fromCardId, toCardId, callsiteRef, kind, changeKind, epistemicStatus: 'source_resolved' }));
  const notes = [
    { id: 'n-branch', cardId: 'c-update', anchorRef: 'branch-market-after', text: 'Button state and tooltip now depend on the Market check', color: 'yellow' },
    { id: 'n-class', cardId: 'c-shop-class', anchorRef: null, text: 'Market is the member HasMarket() reads' }
  ];
  const sections = [
    { id: 's-market', cardId: 'c-update', title: 'Market built → shop available', collapsed: false, color: 'blue', before: { startRef: 'sec-market-before-start', endRef: 'sec-market-before-end' }, after: { startRef: 'sec-market-after-start', endRef: 'sec-market-after-end' } },
    { id: 's-no-market', cardId: 'c-update', title: 'NEW: no Market → button off, hint to build one', collapsed: true, color: 'green', before: null, after: { startRef: 'sec-no-market-after-start', endRef: 'sec-no-market-after-end' } }
  ];
  const codeMap = { schemaVersion: CODE_MAP_SCHEMA_VERSION, sections, frames: [{ id: 'shop-frame', title: 'Shop availability', summary: 'Full method bodies of the shop availability flow with the subsystem declaration as context.', entryCardId: 'c-handle', limitations: ['Static source path, not a runtime trace.'] }], cards, edges, notes };
  const analysis = {
    producer: { name: 'code-lens-fixture-builder', version: '0.1.0', generatorKind: 'fixture', toolVersions: { git: run('--version') } },
    analysisStrategy: 'forensic', repository: { name: 'synthetic-shop', relativeRootLabel: 'synthetic-shop' },
    snapshot: { scope: 'commit-range', baseCommit, targetCommit, consistencyStatus: 'current', branch: 'fixture', includedPaths: paths },
    shared: { task: { status: 'not_provided' }, agentContext: { handoffStatus: 'unavailable', agentEvents: [], decisions: [], reviewFindings: [] }, files, methods, methodVersions, sourceBlobs, sourceRefs, claims: [], checks: [], coverage: { scannedFiles: 4, analyzedFiles: 4, omittedFiles: 0, unresolvedEdges: 0, unparsedMethods: 0, knownMissingContext: ['Runtime order is not observed; this is a static possible path.', 'No agent handoff was supplied.'] } },
    views: { codeMap }
  };
  const board = { format: 'code-lens-board', formatVersion: BOARD_FORMAT_VERSION, boardId: 'shop-availability-fixture', title: 'Shop availability', createdAt: '2026-11-03T00:00:00Z', analysis, canvas: {} };
  await validateBoard(board);
  await mkdir(join(root, 'fixtures', 'boards'), { recursive: true });
  const destination = join(root, 'fixtures', 'boards', 'shop-availability.fixture.codelens.json');
  await writeFile(destination, JSON.stringify(board, null, 2) + '\n');
  console.log(`${destination}\nbase ${baseCommit}\ntarget ${targetCommit}`);
} finally { await rm(temp, { recursive: true, force: true }); }
