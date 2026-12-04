import { z } from 'zod';

const id = z.string().min(1).max(160);
const text = z.string().max(20000);
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const side = z.enum(['before', 'after']);
const epistemic = z.enum(['runtime_observed', 'source_resolved', 'static_possible', 'agent_reported', 'inferred', 'unresolved']);
const sourceStatus = z.enum(['captured', 'absent', 'restricted', 'unresolved', 'too_large']);
const methodChange = z.enum(['added', 'removed', 'modified', 'unchanged', 'unknown']);
const cardRole = z.enum(['flow', 'context']);
/** Named colours an analysis may give a note or a code section; the viewer maps them to its palette. */
export const CODE_MAP_TONES = ['gray', 'violet', 'blue', 'green', 'yellow', 'pink'] as const;
const tone = z.enum(CODE_MAP_TONES);
const lineRange = z.object({ startRef: id, endRef: id });

export const BOARD_FORMAT = 'code-lens-board';
export const BOARD_FORMAT_VERSION = '3.0.0';
export const CODE_MAP_SCHEMA_VERSION = '2.2.0';

// Code Map: one 2D board of full method/type cards joined by callsite-line arrows; frames group the cards of one flow.
// A pre-3.0 `flowId` on a frame pointed at the removed Sequence view; it is accepted and dropped.
const codeMapSchema = z.object({
  schemaVersion: z.string(),
  // `placement: 'side'` (optional, 3.0-compatible): a context frame drawn to the left of the flow frames (extended boards).
  frames: z.array(z.object({ id, title: text, summary: text.default(''), entryCardId: id.nullable().default(null), limitations: z.array(text).default([]), placement: z.enum(['flow', 'side']).optional() })).max(100),
  cards: z.array(z.object({ id, frameId: id.nullable().default(null), symbolId: id, symbolKind: z.enum(['method', 'type']), role: cardRole, className: text, methodChange, roleReason: text.optional() })).max(2000),
  edges: z.array(z.object({ id, side, fromCardId: id, toCardId: id, callsiteRef: id, kind: z.enum(['call', 'reference', 'inherits', 'owns']), changeKind: z.enum(['unchanged', 'added', 'removed', 'modified']), epistemicStatus: epistemic })).max(5000),
  notes: z.array(z.object({ id, cardId: id, anchorRef: id.nullable(), text, color: tone.optional() })).max(2000),
  // A section names a run of lines in one card (a toggle list in the viewer): first and last line on each side where it exists.
  sections: z.array(z.object({ id, cardId: id, title: text, collapsed: z.boolean().default(true), color: tone.optional(), before: lineRange.nullable().default(null), after: lineRange.nullable().default(null) })).max(5000).default([])
});

/** Source-backed facts of a board: what was analysed, its captured source and the Code Map. The viewer never changes it. */
export const analysisSchema = z.object({
  producer: z.object({ name: text, version: text, generatorKind: text, toolVersions: z.record(z.string(), z.string()).default({}) }),
  analysisStrategy: z.enum(['handoff', 'forensic', 'manual']),
  repository: z.object({ name: text, relativeRootLabel: text.optional(), remoteMasked: text.optional() }),
  snapshot: z.object({ scope: z.enum(['working', 'staged', 'commit-range']), baseCommit: z.string().nullable(), targetCommit: z.string().nullable(), consistencyStatus: z.enum(['current', 'stale', 'unavailable']), branch: z.string().nullable(), includedPaths: z.array(text).max(2000) }),
  shared: z.object({
    task: z.object({ status: z.enum(['provided', 'not_provided']), summary: text.optional(), expectedResult: text.optional(), acceptanceCriteria: z.array(text).optional(), source: text.optional() }),
    agentContext: z.object({ handoffStatus: z.enum(['complete', 'partial', 'unavailable']), taskSummary: text.optional(), agentEvents: z.array(z.object({ id, role: text, order: z.number().int(), actionSummary: text, visibleInputRef: text.optional(), visibleOutputRef: text.optional(), evidenceRefs: z.array(id).default([]) })).max(1000), decisions: z.array(z.object({ id, decision: text, reason: text, alternatives: z.array(text), source: text, confidenceQualifier: text })).max(1000), reviewFindings: z.array(z.object({ id, severity: text, summary: text, files: z.array(text), status: text, evidenceRefs: z.array(id) })).max(1000) }),
    files: z.array(z.object({ fileId: id, relativePath: text, displayName: text, language: text, kind: text, oldPresent: z.boolean(), newPresent: z.boolean(), oldHash: sha.nullable(), newHash: sha.nullable(), classNames: z.array(text).default([]), declarationFileIds: z.array(id).default([]) })).max(2000),
    methods: z.array(z.object({ id, qualifiedName: text, signature: text, implementationFileId: id, declarationFileIds: z.array(id).default([]), matchStatus: z.enum(['exact', 'probable', 'uncertain', 'none']), oldVersionId: id.nullable(), newVersionId: id.nullable(), limitations: z.array(text).default([]) })).max(5000),
    methodVersions: z.array(z.object({ id, methodId: id, side, sourceBlobId: id.nullable(), originalPath: text, range: z.object({ startLine: z.number().int().positive(), endLine: z.number().int().positive() }).nullable(), contentHash: sha.nullable(), sourceStatus })).max(10000),
    sourceBlobs: z.array(z.object({ id, side, fileId: id, encoding: z.literal('utf-8'), lineEnding: z.enum(['lf', 'crlf']), contentHash: sha, sourceText: z.string().max(500000) })).max(10000),
    sourceRefs: z.array(z.object({ id, fileId: id, side, startLine: z.number().int().positive(), endLine: z.number().int().positive(), contentHash: sha, symbolId: id.nullable(), excerpt: text.optional() })).max(20000),
    claims: z.array(z.object({ id, statement: text, epistemicStatus: epistemic, sourceRefIds: z.array(id), checkIds: z.array(id).default([]), limitations: z.array(text).default([]) })).max(10000),
    checks: z.array(z.object({ id, status: z.enum(['passed', 'failed', 'not_run', 'unavailable', 'stale', 'reported_unverified']), commandOrMethod: text, exitCode: z.number().int().nullable(), timestamp: z.string().nullable(), snapshotFingerprint: text.nullable(), evidence: text })).max(1000),
    coverage: z.object({ scannedFiles: z.number().int().nonnegative(), analyzedFiles: z.number().int().nonnegative(), omittedFiles: z.number().int().nonnegative(), unresolvedEdges: z.number().int().nonnegative(), unparsedMethods: z.number().int().nonnegative(), knownMissingContext: z.array(text) })
  }),
  views: z.object({
    codeMap: codeMapSchema.optional()
  }).catchall(z.unknown()),
  extensions: z.record(z.string(), z.unknown()).optional()
}).passthrough();

/**
 * The one portable Code Lens file: a self-contained board. `analysis` holds the source-backed facts (validated, hashed);
 * `canvas` holds what the user did on the board (layout, frames, colours, edits, notes, own cards and arrows).
 */
export const boardSchema = z.object({
  format: z.literal(BOARD_FORMAT),
  formatVersion: z.string(),
  boardId: id,
  title: z.string().max(300),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime().optional(),
  analysis: analysisSchema,
  canvas: z.record(z.string(), z.unknown()).default({})
}).passthrough();

export type CodeLensBoard = z.infer<typeof boardSchema>;
export type CodeLensAnalysis = CodeLensBoard['analysis'];
export type MethodChange = z.infer<typeof methodChange>;
export type CodeMapView = NonNullable<CodeLensAnalysis['views']['codeMap']>;
export type CodeMapFrame = CodeMapView['frames'][number];
export type CodeMapCard = CodeMapView['cards'][number];
export type CodeMapEdge = CodeMapView['edges'][number];

type VersionFacts = { sourceStatus: string; contentHash: string | null } | null | undefined;

/** Method-level change derived only from captured version facts; an uncaptured side is never treated as absent. */
export function classifyMethodChange(before: VersionFacts, after: VersionFacts): MethodChange {
  if (before?.sourceStatus === 'absent' && after?.sourceStatus === 'captured') return 'added';
  if (before?.sourceStatus === 'captured' && after?.sourceStatus === 'absent') return 'removed';
  if (before?.sourceStatus === 'captured' && after?.sourceStatus === 'captured') return before.contentHash === after.contentHash ? 'unchanged' : 'modified';
  return 'unknown';
}

export class BoardValidationError extends Error {
  constructor(public readonly issues: string[]) { super(issues.join('\n')); }
}

const ensureUnique = (values: string[], path: string, errors: string[]) => {
  if (new Set(values).size !== values.length) errors.push(`${path}: duplicate IDs`);
};

export async function sha256(source: string): Promise<string> {
  const bytes = new TextEncoder().encode(source.replace(/\r\n/g, '\n'));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

/** Rejects oversized, deeply nested or prototype-polluting JSON before any schema runs. */
function assertSafeJson(input: unknown) {
  const stack: Array<{ value: unknown; depth: number }> = [{ value: input, depth: 0 }];
  let visited = 0;
  while (stack.length) {
    const current = stack.pop()!;
    if (++visited > 400_000) throw new BoardValidationError(['Board has too many JSON values']);
    if (current.depth > 80) throw new BoardValidationError(['Board nesting exceeds 80 levels']);
    if (Array.isArray(current.value)) {
      for (const item of current.value) if (item && typeof item === 'object') stack.push({ value: item, depth: current.depth + 1 });
    } else if (current.value && typeof current.value === 'object') {
      for (const [key, value] of Object.entries(current.value)) {
        if (key === '__proto__' || key === 'prototype' || key === 'constructor') throw new BoardValidationError([`Unsafe JSON key: ${key}`]);
        if (value && typeof value === 'object') stack.push({ value, depth: current.depth + 1 });
      }
    }
  }
}

/** Cross-reference, side and hash checks of the source-backed part of a board. */
async function checkAnalysis(analysis: CodeLensAnalysis, errors: string[]) {
  const s = analysis.shared;
  if (Object.keys(analysis.views).some(key => !/^[a-z][A-Za-z0-9]{0,63}$/.test(key))) errors.push('Unsafe view namespace');
  if (s.sourceBlobs.reduce((sum, blob) => sum + blob.sourceText.length, 0) > 12_000_000) errors.push('Aggregate source exceeds 12 MB');
  const files = new Map(s.files.map(x => [x.fileId, x]));
  const methods = new Map(s.methods.map(x => [x.id, x]));
  const versions = new Map(s.methodVersions.map(x => [x.id, x]));
  const blobs = new Map(s.sourceBlobs.map(x => [x.id, x]));
  const refs = new Map(s.sourceRefs.map(x => [x.id, x]));
  for (const [path, ids] of Object.entries({ files: s.files.map(x => x.fileId), methods: s.methods.map(x => x.id), methodVersions: s.methodVersions.map(x => x.id), sourceBlobs: s.sourceBlobs.map(x => x.id), sourceRefs: s.sourceRefs.map(x => x.id), claims: s.claims.map(x => x.id) })) ensureUnique(ids, path, errors);
  for (const file of s.files) {
    if (/^(?:[a-z]:|\/|\\)|(?:^|[\\/])\.\.(?:[\\/]|$)/i.test(file.relativePath) || file.relativePath.includes('\\')) errors.push(`Unsafe relative path: ${file.relativePath}`);
  }
  for (const blob of s.sourceBlobs) {
    if (!files.has(blob.fileId)) errors.push(`Blob ${blob.id}: unknown file`);
    if (await sha256(blob.sourceText) !== blob.contentHash) errors.push(`Blob ${blob.id}: SHA-256 mismatch`);
  }
  for (const ref of s.sourceRefs) {
    if (!ref.symbolId) continue;
    const version = s.methodVersions.find(item => item.methodId === ref.symbolId && item.side === ref.side && item.sourceStatus === 'captured');
    const blob = version?.sourceBlobId ? blobs.get(version.sourceBlobId) : undefined;
    if (!version?.range || !blob || ref.startLine < version.range.startLine || ref.startLine > version.range.endLine) { errors.push(`Source ref ${ref.id}: outside captured symbol`); continue; }
    const line = blob.sourceText.split(/\r?\n/)[ref.startLine - version.range.startLine];
    if (line === undefined || await sha256(line) !== ref.contentHash) errors.push(`Source ref ${ref.id}: line hash mismatch`);
  }
  for (const method of s.methods) {
    if (!files.has(method.implementationFileId)) errors.push(`Method ${method.id}: unknown implementation file`);
    for (const versionId of [method.oldVersionId, method.newVersionId]) if (versionId && versions.get(versionId)?.methodId !== method.id) errors.push(`Method ${method.id}: bad version reference`);
  }
  for (const version of s.methodVersions) {
    const blob = version.sourceBlobId ? blobs.get(version.sourceBlobId) : undefined;
    if (!methods.has(version.methodId)) errors.push(`Version ${version.id}: unknown method`);
    if (version.sourceStatus === 'captured' && (!blob || blob.side !== version.side || blob.contentHash !== version.contentHash)) errors.push(`Version ${version.id}: missing or mismatched source`);
    if (version.sourceStatus !== 'captured' && version.sourceBlobId) errors.push(`Version ${version.id}: unavailable source has blob`);
  }
  for (const ref of s.sourceRefs) if (!files.has(ref.fileId) || ref.endLine < ref.startLine) errors.push(`Source ref ${ref.id}: invalid file or range`);
  for (const claim of s.claims) {
    if (claim.epistemicStatus === 'source_resolved' && claim.sourceRefIds.length === 0) errors.push(`Claim ${claim.id}: source resolved without anchor`);
    for (const refId of claim.sourceRefIds) if (!refs.has(refId)) errors.push(`Claim ${claim.id}: unknown source ref`);
  }
  const map = analysis.views.codeMap;
  if (map) {
    if (!/^2\./.test(map.schemaVersion)) errors.push('Unsupported Code Map schema version');
    for (const [path, ids] of Object.entries({ 'codeMap.frames': map.frames.map(x => x.id), 'codeMap.cards': map.cards.map(x => x.id), 'codeMap.edges': map.edges.map(x => x.id), 'codeMap.notes': map.notes.map(x => x.id), 'codeMap.sections': map.sections.map(x => x.id) })) ensureUnique(ids, path, errors);
    const frames = new Map(map.frames.map(x => [x.id, x])), cards = new Map(map.cards.map(x => [x.id, x]));
    for (const card of map.cards) {
      const method = methods.get(card.symbolId);
      if (card.frameId && !frames.has(card.frameId)) errors.push(`Card ${card.id}: unknown frame`);
      if (!method) { errors.push(`Card ${card.id}: unknown symbol`); continue; }
      const expected = classifyMethodChange(method.oldVersionId ? versions.get(method.oldVersionId) : undefined, method.newVersionId ? versions.get(method.newVersionId) : undefined);
      if (card.methodChange !== expected) errors.push(`Card ${card.id}: methodChange ${card.methodChange} contradicts captured versions (${expected})`);
    }
    for (const edge of map.edges) {
      const from = cards.get(edge.fromCardId), to = cards.get(edge.toCardId), ref = refs.get(edge.callsiteRef);
      if (!from || !to) { errors.push(`Edge ${edge.id}: unknown card`); continue; }
      if (!ref || ref.side !== edge.side || ref.symbolId !== from.symbolId) errors.push(`Edge ${edge.id}: callsite is not a ${edge.side} line of the caller card`);
    }
    for (const note of map.notes) {
      const ref = note.anchorRef ? refs.get(note.anchorRef) : undefined;
      if (!cards.has(note.cardId)) errors.push(`Note ${note.id}: unknown card`);
      if (note.anchorRef && ref?.symbolId !== cards.get(note.cardId)?.symbolId) errors.push(`Note ${note.id}: anchor outside its card`);
    }
    for (const section of map.sections) {
      const card = cards.get(section.cardId);
      if (!card) { errors.push(`Section ${section.id}: unknown card`); continue; }
      if (!section.before && !section.after) errors.push(`Section ${section.id}: no lines on either side`);
      for (const which of ['before', 'after'] as const) {
        const range = section[which];
        if (!range) continue;
        const start = refs.get(range.startRef), end = refs.get(range.endRef);
        if (!start || !end || start.side !== which || end.side !== which || start.symbolId !== card.symbolId || end.symbolId !== card.symbolId) errors.push(`Section ${section.id}: ${which} lines are not ${which} lines of its card`);
        else if (end.startLine < start.startLine) errors.push(`Section ${section.id}: ${which} range ends before it starts`);
      }
    }
    for (const frame of map.frames) {
      if (frame.entryCardId && cards.get(frame.entryCardId)?.frameId !== frame.id) errors.push(`Frame ${frame.id}: entry card outside the frame`);
    }
  }
}

export async function validateBoard(input: unknown): Promise<CodeLensBoard> {
  if (!input || typeof input !== 'object') throw new BoardValidationError(['Board must be an object']);
  assertSafeJson(input);
  const head = input as Record<string, unknown>;
  if (head.format !== BOARD_FORMAT) throw new BoardValidationError(['Not a Code Lens board file']);
  if (typeof head.formatVersion !== 'string' || !/^3\./.test(head.formatVersion)) throw new BoardValidationError([`Unsupported board format version: ${String(head.formatVersion)}`]);
  const parsed = boardSchema.safeParse(input);
  if (!parsed.success) throw new BoardValidationError(parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`));
  const errors: string[] = [];
  await checkAnalysis(parsed.data.analysis, errors);
  if (errors.length) throw new BoardValidationError(errors);
  return parsed.data;
}

/** An analysis with no source facts: the starting point of a board the user creates by hand. */
export function emptyAnalysis(): CodeLensAnalysis {
  return {
    producer: { name: 'code-lens-viewer', version: '0.2.0', generatorKind: 'manual', toolVersions: {} }, analysisStrategy: 'manual', repository: { name: '' },
    snapshot: { scope: 'working', baseCommit: null, targetCommit: null, consistencyStatus: 'unavailable', branch: null, includedPaths: [] },
    shared: { task: { status: 'not_provided' }, agentContext: { handoffStatus: 'unavailable', agentEvents: [], decisions: [], reviewFindings: [] }, files: [], methods: [], methodVersions: [], sourceBlobs: [], sourceRefs: [], claims: [], checks: [], coverage: { scannedFiles: 0, analyzedFiles: 0, omittedFiles: 0, unresolvedEdges: 0, unparsedMethods: 0, knownMissingContext: [] } },
    views: {}
  };
}

type Loose = Record<string, any>;
/** 2.x → 3.0: the Sequence view and the frames' links to its flows are dropped; everything else is kept as it is. */
function boardV2ToV3(board: Loose): Loose {
  const { sequenceDiagram: _sequence, ...views } = board.analysis?.views ?? {};
  const codeMap = views.codeMap && { ...views.codeMap, schemaVersion: CODE_MAP_SCHEMA_VERSION, frames: (views.codeMap.frames ?? []).map(({ flowId: _flow, ...frame }: Loose) => frame) };
  return { ...board, formatVersion: BOARD_FORMAT_VERSION, analysis: { ...board.analysis, views: { ...views, ...(codeMap ? { codeMap } : {}) } } };
}
/** Converts a legacy `code-lens-report` 1.x (several Code Map boards) into a 2.x board whose old boards become frames. */
function legacyReportToBoard(report: Loose): Loose {
  if (typeof report.formatVersion !== 'string' || !/^1\./.test(report.formatVersion)) throw new BoardValidationError([`Unsupported legacy report version: ${String(report.formatVersion)}`]);
  const { format: _format, formatVersion: _version, reportId, createdAt, views = {}, ...rest } = report;
  const map = views.codeMap as Loose | undefined;
  const strip = (item: Loose) => { const { boardId: _board, ...other } = item; return other; };
  const codeMap = map && {
    schemaVersion: '2.0.0',
    frames: (map.boards ?? []).map((b: Loose) => ({ id: b.id, title: b.title, summary: b.summary ?? '', entryCardId: b.entryCardId ?? null, limitations: b.limitations ?? [] })),
    cards: (map.cards ?? []).map((c: Loose) => ({ ...strip(c), frameId: c.boardId ?? null })),
    edges: (map.edges ?? []).map(strip),
    notes: (map.notes ?? []).map(strip)
  };
  const title = map?.boards?.[0]?.title ?? views.sequenceDiagram?.flows?.[0]?.title ?? rest.repository?.name ?? reportId;
  return { format: BOARD_FORMAT, formatVersion: '2.0.0', boardId: reportId, title: String(title ?? 'Board').slice(0, 300), createdAt, analysis: { ...rest, views: { ...views, ...(codeMap ? { codeMap } : {}) } }, canvas: {} };
}

export type LegacyKind = 'board-2' | 'report' | 'bundle';
export type LoadedBoard = { board: CodeLensBoard; legacy?: { kind: LegacyKind; reportId: string; createdAt: string; overlay?: unknown } };

/** Accepts the current board format and, for migration only, a 2.x board, a 1.x report or a report+overlay bundle. Everything is validated as a 3.x board. */
export async function loadBoardFile(input: unknown): Promise<LoadedBoard> {
  if (!input || typeof input !== 'object') throw new BoardValidationError(['File must be a JSON object']);
  assertSafeJson(input);
  const raw = input as Loose;
  const legacy = (kind: LegacyKind, report: Loose) => ({ kind, reportId: String(report.reportId ?? report.boardId), createdAt: String(report.createdAt) });
  if (raw.format === BOARD_FORMAT && typeof raw.formatVersion === 'string' && /^2\./.test(raw.formatVersion)) return { board: await validateBoard(boardV2ToV3(raw)), legacy: legacy('board-2', raw) };
  if (raw.format === BOARD_FORMAT) return { board: await validateBoard(raw) };
  if (raw.format === 'code-lens-report') return { board: await validateBoard(boardV2ToV3(legacyReportToBoard(raw))), legacy: legacy('report', raw) };
  if (raw.format === 'code-lens-bundle' && raw.report && typeof raw.report === 'object') return { board: await validateBoard(boardV2ToV3(legacyReportToBoard(raw.report))), legacy: { ...legacy('bundle', raw.report), overlay: raw.overlay } };
  throw new BoardValidationError(['Not a Code Lens board file']);
}

export function parseBoardJson(json: string): unknown {
  if (new TextEncoder().encode(json).length > 50_000_000) throw new BoardValidationError(['Board exceeds 50 MB']);
  return JSON.parse(json);
}
