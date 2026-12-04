import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { BOARD_FORMAT, BOARD_FORMAT_VERSION, CODE_MAP_SCHEMA_VERSION, CODE_MAP_TONES, classifyMethodChange, validateBoard, type CodeLensBoard } from '@code-lens/report-schema';

const side = z.enum(['before', 'after']);
const hash = (value: string) => createHash('sha256').update(value.replace(/\r\n/g, '\n'), 'utf8').digest('hex');
const lines = z.object({ start: z.number().int().positive(), end: z.number().int().positive() });
const pathSchema = z.string().min(1).max(1000).refine(value => !/^(?:[a-z]:|\/|\\)|(?:^|[\\/])\.\.(?:[\\/]|$)/i.test(value) && !value.includes('\\'), 'Unsafe relative path');
/** Card group of a function or module without a class: its file name without the extension (`src/cart.js` -> `cart`). */
const fileStem = (path: string) => path.split('/').at(-1)!.replace(/\.[^.]+$/, '') || path;
const frameSchema = z.object({
  id: z.string(), title: z.string(), summary: z.string().default(''), entryCardId: z.string().nullable().default(null), entryMethodId: z.string().nullable().default(null), limitations: z.array(z.string()).default([]), placement: z.enum(['flow', 'side']).optional(),
  cards: z.array(z.object({ id: z.string(), methodId: z.string(), kind: z.enum(['method', 'type']).default('method'), role: z.enum(['flow', 'context']), className: z.string().optional(), roleReason: z.string().optional() })),
  edges: z.array(z.object({ id: z.string(), side, from: z.string(), to: z.string(), callsiteLine: z.number().int().positive(), kind: z.enum(['call', 'reference', 'inherits', 'owns']).default('call'), changeKind: z.enum(['unchanged', 'added', 'removed', 'modified']).default('unchanged'), epistemicStatus: z.enum(['runtime_observed', 'source_resolved', 'static_possible', 'agent_reported', 'inferred', 'unresolved']).default('static_possible') })).default([]),
  notes: z.array(z.object({ id: z.string(), cardId: z.string(), side: side.optional(), line: z.number().int().positive().optional(), text: z.string(), color: z.enum(CODE_MAP_TONES).optional() })).default([]),
  sections: z.array(z.object({ id: z.string(), cardId: z.string(), title: z.string(), open: z.boolean().default(false), color: z.enum(CODE_MAP_TONES).optional(), before: lines.optional(), after: lines.optional() })).default([])
});
const analysisSchema = z.object({
  boardId: z.string().optional(), reportId: z.string().optional(), title: z.string().optional(), createdAt: z.string().optional(),
  strategy: z.enum(['handoff', 'forensic']).default('forensic'),
  repository: z.object({ name: z.string(), branch: z.string().nullable().default(null), scope: z.enum(['working', 'staged', 'commit-range']).default('working'), baseCommit: z.string().nullable().default(null), targetCommit: z.string().nullable().default(null) }),
  task: z.object({ status: z.enum(['provided', 'not_provided']), summary: z.string().optional(), expectedResult: z.string().optional(), acceptanceCriteria: z.array(z.string()).optional(), source: z.string().optional() }).default({ status: 'not_provided' }),
  agentContext: z.object({ handoffStatus: z.enum(['complete', 'partial', 'unavailable']).default('unavailable'), taskSummary: z.string().optional(), agentEvents: z.array(z.any()).default([]), decisions: z.array(z.any()).default([]), reviewFindings: z.array(z.any()).default([]) }).default({ handoffStatus: 'unavailable', agentEvents: [], decisions: [], reviewFindings: [] }),
  files: z.array(z.object({ path: pathSchema, language: z.string().default('cpp'), classNames: z.array(z.string()).default([]), oldHash: z.string().nullable().default(null), newHash: z.string().nullable().default(null) })),
  methods: z.array(z.object({ id: z.string(), qualifiedName: z.string(), signature: z.string(), filePath: pathSchema, matchStatus: z.enum(['exact', 'probable', 'uncertain', 'none']).default('exact'), before: z.object({ sourceText: z.string(), startLine: z.number().int().positive() }).nullable().default(null), after: z.object({ sourceText: z.string(), startLine: z.number().int().positive() }).nullable().default(null), beforeStatus: z.enum(['absent', 'restricted', 'unresolved', 'too_large']).default('unresolved'), afterStatus: z.enum(['absent', 'restricted', 'unresolved', 'too_large']).default('unresolved'), limitations: z.array(z.string()).default([]) })),
  // `frames` group the cards of one flow on the single board; `boards` is the pre-2.0 name and is read the same way. Pre-3.0 `flows` are ignored.
  codeMap: z.object({ frames: z.array(frameSchema).optional(), boards: z.array(frameSchema).optional() }).optional()
});

export async function buildBoardFromAnalysis(value: unknown): Promise<CodeLensBoard> {
  const analysis = analysisSchema.parse(value);
  const fileId = (path: string) => `file-${hash(path).slice(0, 16)}`;
  const fileByPath = new Map(analysis.files.map(file => [file.path, file]));
  const methodById = new Map(analysis.methods.map(method => [method.id, method]));
  const files = analysis.files.map(file => ({ fileId: fileId(file.path), relativePath: file.path, displayName: file.path.split('/').at(-1)!, language: file.language, kind: 'implementation', oldPresent: !!file.oldHash || analysis.methods.some(method => method.filePath === file.path && method.before), newPresent: !!file.newHash || analysis.methods.some(method => method.filePath === file.path && method.after), oldHash: file.oldHash, newHash: file.newHash, classNames: file.classNames, declarationFileIds: [] as string[] }));
  const methods = analysis.methods.map(method => ({ id: method.id, qualifiedName: method.qualifiedName, signature: method.signature, implementationFileId: fileId(method.filePath), declarationFileIds: [] as string[], matchStatus: method.matchStatus, oldVersionId: `${method.id}-before`, newVersionId: `${method.id}-after`, limitations: method.limitations }));
  const methodVersions = analysis.methods.flatMap(method => (['before', 'after'] as const).map(which => { const source = method[which]; return { id: `${method.id}-${which}`, methodId: method.id, side: which, sourceBlobId: source ? `blob-${method.id}-${which}` : null, originalPath: method.filePath, range: source ? { startLine: source.startLine, endLine: source.startLine + source.sourceText.replace(/\r\n/g, '\n').split('\n').length - 1 } : null, contentHash: source ? hash(source.sourceText) : null, sourceStatus: source ? 'captured' as const : method[`${which}Status` as const] }; }));
  const sourceBlobs = analysis.methods.flatMap(method => (['before', 'after'] as const).flatMap(which => { const source = method[which]; return source ? [{ id: `blob-${method.id}-${which}`, side: which, fileId: fileId(method.filePath), encoding: 'utf-8' as const, lineEnding: source.sourceText.includes('\r\n') ? 'crlf' as const : 'lf' as const, contentHash: hash(source.sourceText), sourceText: source.sourceText }] : []; }));
  const sourceRefs = analysis.methods.flatMap(method => (['before', 'after'] as const).flatMap(which => { const source = method[which]; return source ? [{ id: `target-${method.id}-${which}`, fileId: fileId(method.filePath), side: which, startLine: source.startLine, endLine: source.startLine, contentHash: hash(source.sourceText.split(/\r?\n/)[0]), symbolId: method.id }] : []; }));
  for (const method of analysis.methods) if (!fileByPath.has(method.filePath)) throw new Error(`Method ${method.id} references unknown file`);
  // A Code Map line anchor becomes a hashed source ref inside the captured caller (or note owner) on that side.
  const lineRef = (refId: string, methodId: string, which: 'before' | 'after', lineNumber: number) => {
    const method = methodById.get(methodId), source = method?.[which];
    if (!method || !source) throw new Error(`${refId}: ${methodId} is not captured on ${which}`);
    const line = source.sourceText.split(/\r?\n/)[lineNumber - source.startLine];
    if (line === undefined || lineNumber < source.startLine) throw new Error(`${refId}: line ${lineNumber} is outside captured ${methodId}`);
    sourceRefs.push({ id: refId, fileId: fileId(method.filePath), side: which, startLine: lineNumber, endLine: lineNumber, contentHash: hash(line), symbolId: method.id });
    return { refId, line };
  };
  const versionFacts = (methodId: string, which: 'before' | 'after') => { const version = methodVersions.find(item => item.id === `${methodId}-${which}`); return version && { sourceStatus: version.sourceStatus, contentHash: version.contentHash }; };
  const frameInput = analysis.codeMap?.frames ?? analysis.codeMap?.boards;
  const codeMap = frameInput && (() => {
    const frames = frameInput;
    const cards = frames.flatMap(frame => frame.cards.map(card => {
      if (!methodById.has(card.methodId)) throw new Error(`Card ${card.id} references unknown method ${card.methodId}`);
      return { id: card.id, frameId: frame.id, symbolId: card.methodId, symbolKind: card.kind, role: card.role, className: card.className?.trim() || fileStem(methodById.get(card.methodId)!.filePath), methodChange: classifyMethodChange(versionFacts(card.methodId, 'before'), versionFacts(card.methodId, 'after')), ...(card.roleReason ? { roleReason: card.roleReason } : {}) };
    }));
    const cardById = new Map(cards.map(card => [card.id, card]));
    const edges = frames.flatMap(frame => frame.edges.map(edge => {
      const from = cardById.get(edge.from), to = cardById.get(edge.to);
      if (!from || !to) throw new Error(`Edge ${edge.id} references an unknown card`);
      const { refId, line } = lineRef(`cm-call-${edge.id}`, from.symbolId, edge.side, edge.callsiteLine);
      if (edge.epistemicStatus === 'source_resolved' && edge.kind === 'call') {
        const targetName = methodById.get(to.symbolId)!.qualifiedName.split('::').at(-1)!.replace(/\(.*$/, '');
        if (!line.includes(`${targetName}(`)) throw new Error(`Edge ${edge.id} callsite does not name ${targetName}`);
      }
      // Class relations come from a real declaration line: `inherits` from the derived type's declaration naming its base,
      // `owns` from the member, field or creation line naming the owned type.
      if (edge.epistemicStatus === 'source_resolved' && (edge.kind === 'inherits' || edge.kind === 'owns')) {
        const typeName = (to.className || methodById.get(to.symbolId)!.qualifiedName).split('::').at(-1)!.replace(/\(.*$/, '').trim();
        if (!line.split(/[^\w$]+/).includes(typeName)) throw new Error(`Edge ${edge.id} line does not name ${typeName}`);
      }
      return { id: edge.id, side: edge.side, fromCardId: from.id, toCardId: to.id, callsiteRef: refId, kind: edge.kind, changeKind: edge.changeKind, epistemicStatus: edge.epistemicStatus };
    }));
    const notes = frames.flatMap(frame => frame.notes.map(note => {
      const card = cardById.get(note.cardId);
      if (!card) throw new Error(`Note ${note.id} references an unknown card`);
      const anchorRef = note.line ? lineRef(`cm-note-${note.id}`, card.symbolId, note.side ?? 'after', note.line).refId : null;
      return { id: note.id, cardId: card.id, anchorRef, text: note.text, ...(note.color ? { color: note.color } : {}) };
    }));
    // A section's first and last line on each side become hashed refs inside its card, like callsites.
    const sections = frames.flatMap(frame => frame.sections.map(section => {
      const card = cardById.get(section.cardId);
      if (!card) throw new Error(`Section ${section.id} references an unknown card`);
      if (!section.before && !section.after) throw new Error(`Section ${section.id} has no lines on either side`);
      const range = (which: 'before' | 'after') => {
        const value = section[which];
        if (!value) return null;
        if (value.end < value.start) throw new Error(`Section ${section.id}: ${which} end ${value.end} is before start ${value.start}`);
        return { startRef: lineRef(`cm-sec-${section.id}-${which}-start`, card.symbolId, which, value.start).refId, endRef: lineRef(`cm-sec-${section.id}-${which}-end`, card.symbolId, which, value.end).refId };
      };
      return { id: section.id, cardId: card.id, title: section.title, collapsed: !section.open, ...(section.color ? { color: section.color } : {}), before: range('before'), after: range('after') };
    }));
    const frameViews = frames.map(frame => {
      const entry = frame.entryCardId ?? frame.cards.find(card => card.methodId === frame.entryMethodId)?.id ?? frame.cards[0]?.id ?? null;
      if (frame.entryMethodId && !methodById.has(frame.entryMethodId)) throw new Error(`Frame ${frame.id} entry method ${frame.entryMethodId} is unknown`);
      return { id: frame.id, title: frame.title, summary: frame.summary, entryCardId: entry, limitations: frame.limitations, ...(frame.placement === 'side' ? { placement: 'side' as const } : {}) };
    });
    return { schemaVersion: CODE_MAP_SCHEMA_VERSION, frames: frameViews, cards, edges, notes, sections };
  })();
  const boardAnalysis = { producer: { name: 'code-lens-cli', version: '0.1.0', generatorKind: 'skill-analysis', toolVersions: {} }, analysisStrategy: analysis.strategy, repository: { name: analysis.repository.name }, snapshot: { scope: analysis.repository.scope, baseCommit: analysis.repository.baseCommit, targetCommit: analysis.repository.targetCommit, consistencyStatus: 'unavailable', branch: analysis.repository.branch, includedPaths: analysis.files.map(file => file.path) }, shared: { task: analysis.task, agentContext: analysis.agentContext, files, methods, methodVersions, sourceBlobs, sourceRefs, claims: [] as never[], checks: [] as never[], coverage: { scannedFiles: analysis.files.length, analyzedFiles: analysis.files.length, omittedFiles: 0, unresolvedEdges: codeMap?.edges.filter(edge => edge.epistemicStatus !== 'source_resolved').length ?? 0, unparsedMethods: 0, knownMissingContext: analysis.agentContext.handoffStatus === 'unavailable' ? ['No agent handoff supplied.'] : [] } }, views: { ...(codeMap ? { codeMap } : {}) } };
  const title = analysis.title ?? (codeMap?.frames.length === 1 ? codeMap.frames[0].title : analysis.repository.name);
  return validateBoard({ format: BOARD_FORMAT, formatVersion: BOARD_FORMAT_VERSION, boardId: analysis.boardId ?? analysis.reportId ?? randomUUID(), title, createdAt: analysis.createdAt ?? new Date().toISOString(), analysis: boardAnalysis, canvas: {} });
}
