// Builds the synthetic MCP demo board from the synthetic shop fixture and plants canary markers.
// The canaries let tests (and a manual transcript search) prove that board content never reaches model-facing output.
// Run after `npm run build -w @code-lens/report-schema`: node scripts/build-mcp-demo.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { sha256, validateBoard } from '../packages/report-schema/dist/index.js';

export const CANARIES = {
  before: 'CODELENS_CANARY_BEFORE_K4P9Z',
  after: 'CODELENS_CANARY_AFTER_M7Q2X',
  note: 'CODELENS_CANARY_NOTE_W3R8V',
};

const source = resolve('fixtures/boards/shop-availability.fixture.codelens.json');
const out = resolve('fixtures/boards/mcp-demo.fixture.codelens.json');
const board = JSON.parse(await readFile(source, 'utf8'));
const shared = board.analysis.shared;

/** Appends a comment line to a captured method version and keeps every hash and range consistent. */
async function plant(blobId, marker) {
  const blob = shared.sourceBlobs.find(item => item.id === blobId);
  blob.sourceText = `${blob.sourceText}\n// ${marker} synthetic marker, not real code`;
  blob.contentHash = await sha256(blob.sourceText);
  for (const version of shared.methodVersions.filter(item => item.sourceBlobId === blobId)) {
    version.contentHash = blob.contentHash;
    version.range.endLine += 1;
  }
}
await plant('blob-update-before', CANARIES.before);
await plant('blob-update-after', CANARIES.after);

board.boardId = 'code-lens-mcp-demo';
board.title = 'Code Lens MCP demo (synthetic)';
board.canvas = { notes: [{ id: 'canary-note', x: 40, y: -120, w: 320, text: `${CANARIES.note}: synthetic note for privacy checks` }] };
await validateBoard(board);
await writeFile(out, JSON.stringify(board, null, 2) + '\n');
console.log(`Wrote ${out}`);
