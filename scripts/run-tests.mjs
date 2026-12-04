import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';

const temp = resolve('.tmp', 'test-runtime');
await mkdir(temp, { recursive: true });
// Synthetic Git repositories must live outside this checkout (a folder inside it would belong to this repository).
const gitFixtures = process.env.CODE_LENS_TEST_TMP ?? join(tmpdir(), 'code-lens-git-fixtures');
const child = spawn(process.execPath, [join(resolve('.'), 'node_modules', 'vitest', 'vitest.mjs'), 'run', ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, TMP: temp, TEMP: temp, TMPDIR: temp, CODE_LENS_TEST_TMP: gitFixtures, CODE_LENS_DATA_DIR: process.env.CODE_LENS_DATA_DIR ?? resolve('.tmp', 'test-data'), CODE_LENS_NO_LAUNCH: '1' }, windowsHide: true });
child.on('exit', code => { process.exitCode = code ?? 1; });
