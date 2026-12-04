// Builds the read-only Code Map view for the MCP App as ONE self-contained HTML file
// (hosts sandbox the view and block external scripts): apps/mcp/dist/ui/board.html.
// The same file with a no-network Content-Security-Policy becomes the offline viewer for the user's own boards:
// apps/mcp/dist/ui/viewer.html (opened from disk, the board is picked by hand and never leaves that window).
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const outDir = resolve(import.meta.dirname, '../mcp/dist/ui');
const VIEWER_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none'; object-src 'none'; worker-src 'none'";

function offlineViewer(): Plugin {
  return {
    name: 'code-lens-offline-viewer',
    apply: 'build',
    async closeBundle() {
      const html = await readFile(resolve(outDir, 'board.html'), 'utf8');
      const viewer = html
        .replace(/<head>/i, `<head><meta http-equiv="Content-Security-Policy" content="${VIEWER_CSP}">`)
        .replace('<title>Code Lens map</title>', '<title>Code Lens offline viewer</title>');
      if (!viewer.includes("connect-src 'none'")) throw new Error('offline viewer: CSP was not injected');
      await writeFile(resolve(outDir, 'viewer.html'), viewer);
    },
  };
}

export default defineConfig({
  root: import.meta.dirname,
  plugins: [viteSingleFile(), offlineViewer()],
  build: { outDir, emptyOutDir: true, rollupOptions: { input: resolve(import.meta.dirname, 'board.html') } },
});
