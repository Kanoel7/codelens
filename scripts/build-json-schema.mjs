import { writeFile } from 'node:fs/promises';
import { toJSONSchema } from 'zod';
import { boardSchema } from '../packages/report-schema/dist/index.js';

const schema = toJSONSchema(boardSchema, { target: 'draft-2020-12' });
schema.$id = 'https://code-lens.local/schemas/board-3.0.0.json';
schema.title = 'Code Lens board 3.0.0';
await writeFile(new URL('../packages/report-schema/board.schema.json', import.meta.url), JSON.stringify(schema, null, 2) + '\n');
