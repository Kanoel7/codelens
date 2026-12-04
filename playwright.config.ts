import { resolve } from 'node:path';
import { defineConfig } from '@playwright/test';

// Every spec starts its own stdio server or opens a built file; there is no web-site preview server.
// Tests never touch the real Code Lens data folder.
process.env.CODE_LENS_DATA_DIR ??= resolve('.tmp', 'e2e-data');
process.env.CODE_LENS_NO_LAUNCH ??= '1';
export default defineConfig({ testDir: 'tests/e2e', outputDir: '.tmp/test-results', use: { viewport: { width: 1440, height: 900 }, locale: 'en-US', channel: 'chrome' } });
