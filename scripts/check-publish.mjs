#!/usr/bin/env node
// Pre-publication check of what would become public: every file Git would track (tracked + untracked, minus
// .gitignore) and every file inside the release assets. Works before the first commit.
//   - path allowlist (anything else is reported),
//   - forbidden files (.env, logs, keys, real boards outside fixtures, node_modules, build output),
//   - secret patterns (tokens, private keys) - only file and pattern name are printed, never the match,
//   - machine ties (this checkout's path, the home folder, the user name),
//   - external URLs are listed by host for a human look.
// Usage: node scripts/check-publish.mjs [release-assets]
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const assets = resolve(repo, process.argv[2] ?? 'release-assets');

const ALLOW = [
  /^\.github\/(FUNDING\.yml|CODEOWNERS)$/, // repository metadata: review the values by hand before publishing
  /^(README\.md|CONTRIBUTING\.md|AGENTS\.md|LICENSE|\.gitignore|package\.json|package-lock\.json|playwright\.config\.ts|vitest\.config\.ts)$/,
  /^apps\/mcp\/(package\.json|tsconfig\.json|src\/[\w.-]+\.ts)$/,
  /^apps\/web\/(package\.json|tsconfig\.json|board\.html|vite\.mcp\.config\.ts|src\/[\w.-]+\.(ts|tsx|css))$/,
  /^packages\/(report-schema|analysis)\/(package\.json|tsconfig\.json|board\.schema\.json|src\/[\w.-]+\.ts)$/,
  /^skill\/code-lens\/(SKILL\.md|references\/[\w.-]+\.md)$/,
  /^fixtures\/(boards|legacy)\/[\w.-]+\.fixture\.codelens\.json$/,
  /^fixtures\/source-repos\/shop\/(before|after)\/Source\/[\w/.-]+\.(h|cpp)$/,
  /^scripts\/[\w-]+\.mjs$/,
  /^tests\/([\w.-]+\.test\.ts|support\/[\w.-]+\.ts|e2e\/[\w.-]+\.spec\.ts)$/,
  /^docs\/([\w.-]+\.md|images\/[\w.-]+\.png)$/,
];
const FORBIDDEN = [/(^|\/)\.env/i, /\.log$/i, /\.(pem|key|p12|pfx)$/i, /(^|\/)id_(rsa|ed25519)/, /(^|\/)node_modules\//, /(^|\/)dist\//, /(^|\/)\.tmp\//, /(^|\/)release-assets\//];
const SECRETS = {
  'GitHub token': /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}/,
  'OpenAI/Anthropic key': /\bsk-(ant-)?[A-Za-z0-9_-]{32,}/,
  'AWS key': /\bAKIA[0-9A-Z]{16}\b/,
  'Slack token': /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  'Telegram bot token': /\b\d{8,10}:AA[A-Za-z0-9_-]{30,}\b/,
  'Google API key': /\bAIza[0-9A-Za-z_-]{35}\b/,
  'private key block': /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  'password assignment': /\b(password|passwd|secret|api[_-]?key|token)\s*[:=]\s*["'][^"'\s]{12,}["']/i,
};
const user = userInfo().username;
const MACHINE = [repo, repo.replaceAll('\\', '/'), homedir(), homedir().replaceAll('\\', '/'), user.length >= 4 ? user : null, /[A-Z]:[\\/]Users[\\/]/, /[A-Z]:[\\/]MyAI/i, /\/home\/[a-z]/, /\/Users\/[A-Za-z]/].filter(Boolean);

let problems = 0;
const report = (msg) => { problems++; console.log(`FAIL  ${msg}`); };
const hosts = new Map();
function scan(label, text) {
  for (const [name, rx] of Object.entries(SECRETS)) if (rx.test(text)) report(`${label}: looks like a ${name} (match not printed)`);
  for (const marker of MACHINE) if (typeof marker === 'string' ? text.includes(marker) : marker.test(text)) report(`${label}: machine/user path or name (${typeof marker === 'string' ? 'local marker' : marker})`);
  for (const m of text.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) hosts.set(m[1].toLowerCase(), (hosts.get(m[1].toLowerCase()) ?? new Set()).add(label));
}

// 1. repository files Git would publish
const files = execFileSync(process.env.GIT_EXE ?? 'git', ['-C', repo, 'ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).split('\n').filter(Boolean).sort();
for (const file of files) {
  if (FORBIDDEN.some(rx => rx.test(file))) report(`${file}: forbidden file`);
  else if (!ALLOW.some(rx => rx.test(file))) report(`${file}: not in the allowlist`);
  if (!/\.png$/.test(file)) scan(file, readFileSync(join(repo, file), 'utf8'));
}
console.log(`Repository: ${files.length} files would be public`);

// 2. release assets and the files inside every archive
if (existsSync(assets)) {
  const ASSET_ALLOW = /^(CodeLens\.mcpb|CodeLens-Codex\.zip|CodeLens-Codex-\d+\.\d+\.\d+-Direct\.zip|CodeLens-Viewer\.html|SHA256SUMS\.txt)$/;
  for (const name of readdirSync(assets).sort()) {
    if (!ASSET_ALLOW.test(name)) { report(`release-assets/${name}: not an expected asset`); continue; }
    const data = readFileSync(join(assets, name));
    if (/\.(zip|mcpb)$/.test(name)) {
      const entries = Object.entries(unzipSync(new Uint8Array(data)));
      for (const [entry, bytes] of entries) {
        if (FORBIDDEN.some(rx => rx.test(entry)) || /\.codelens\.json$/.test(entry) && !/mcp-demo\.fixture\.codelens\.json$/.test(entry)) report(`${name}!${entry}: forbidden file`);
        scan(`${name}!${entry}`, Buffer.from(bytes).toString('utf8'));
      }
      const rootLicense = readFileSync(join(repo, 'LICENSE'));
      const licences = entries.filter(([entry]) => /(^|\/)LICENSE\.txt$/.test(entry));
      if (!licences.length || licences.some(([, bytes]) => !Buffer.from(bytes).equals(rootLicense))) report(`${name}: LICENSE.txt missing or different from the root LICENSE`);
      const notices = entries.filter(([entry]) => /(^|\/)THIRD_PARTY_NOTICES\.txt$/.test(entry));
      if (notices.length !== licences.length || notices.some(([, bytes]) => !/Permission is hereby granted/.test(Buffer.from(bytes).toString('utf8')))) report(`${name}: THIRD_PARTY_NOTICES.txt missing or empty`);
      console.log(`Asset ${name}: ${entries.length} entries scanned`);
    } else { scan(name, data.toString('utf8')); console.log(`Asset ${name}: scanned`); }
  }
} else console.log(`No ${assets}; release assets not scanned`);

console.log('\nExternal URL hosts (review by hand):');
for (const [host, where] of [...hosts].sort()) console.log(`  ${host}  (${where.size} file(s))`);
console.log(`\nRESULT: ${problems ? `FAILED (${problems})` : 'OK'}`);
process.exit(problems ? 1 : 0);
