# Publishing checklist (manager / owner)

Nothing here is automated: no CI publishes, pushes or uploads anything, and there is no CI with secrets.

Fixed decisions: repository `Kanoel7/codelens`, brand "Code Lens", version 0.7.2 (tag `v0.7.2`), MIT licence
(root `LICENSE`, shipped verbatim as `LICENSE.txt` in every package), Patreon link in `README.md`,
`.github/FUNDING.yml` (`patreon: Kanoel7`), `.github/CODEOWNERS` (`* @Kanoel7`). Install ids stay `code-lens-demo`
(MCPB `name`, Codex marketplace) and `code-lens` (plugin). In the owner's live test Claude Desktop still listed 0.7.0 and
0.7.1 as two entries, so the guides tell users to uninstall an older Code Lens entry first.

## Build and check (local)

```
npm ci
npm run release
node scripts/check-publish.mjs release-assets
```

(If Node cannot start `git` from `PATH`, set `GIT_EXE` to the full path of `git.exe` for `check-publish`.)

- [ ] `npm run release` ends with `RESULT: OK` (build, unit tests, packages in `release-assets/`, package smoke incl.
      `LICENSE.txt` = root `LICENSE` and `THIRD_PARTY_NOTICES.txt` in every package).
- [ ] Optional browser suite: `npm run test:e2e` (needs Chrome).
- [ ] `check-publish` ends with `RESULT: OK`; review the listed external URL hosts.
- [ ] `git status --ignored` shows `node_modules/`, `.tmp/`, `release-assets/`, `dist/` only as ignored.

## First commit and remote (manager only)

- [ ] First commit on `main` with the owner as author; create `Kanoel7/codelens`; push `main`.

## Protect `main` on GitHub (manual, in repository Settings)

`.github/CODEOWNERS` only names the owner; it enforces nothing until these settings are on.
Settings → Rules → Rulesets (or Branches → branch protection rule) for `main`:

- [ ] Require a pull request before merging, with 1 approval and **Require review from Code Owners**.
- [ ] **Dismiss stale pull request approvals when new commits are pushed** (and, if offered, require approval of the
      most recent push).
- [ ] Block force pushes and block deletion of `main`.
- [ ] No bypass in the normal flow (no bypass list for contributors or apps).
- [ ] Settings → General: auto-merge **off**.
- [ ] Collaborators: grant contributors no write access; contributions come as PRs from forks.
- [ ] Actions (if ever enabled): require approval for workflows from fork PRs and never expose secrets to them.

Trade-off: GitHub does not let an author approve their own PR, so with "PR + Code Owner review" the owner cannot merge
their own PR without a second reviewer. Decide consciously: either put only the owner on the ruleset bypass list as a
documented exception for their own PRs, or have a second trusted reviewer. Do not add an automatic bypass.

## Live checks that need a person (not done by the automated suite)

Use a small synthetic test project, not a real one, and the downloaded release assets. For example, in an empty
folder `codelens-live-test`: `git init`; create `cart.js` with `function total(items) { return items.reduce((s, i) => s + i.price, 0); }`
and `function checkout(items) { return total(items); }`; `git add . && git commit -m base`; then change `checkout` to
call a new `function discount(t) { return t * 0.9; }` when `total(items) > 100`, and do not commit.

1. [ ] **Codex Desktop:** Plugins → Add → New plugin → `CodeLens-Codex-0.7.2-Direct.zip`. Open the test project, new
       chat: `Make a Code Lens board of my changes` → a panel next to the chat with cards `checkout`, `total`,
       `discount`, arrows from the call lines, **Show changes** switches Before/After; the chat answer has only the
       title and counts and says the board was sent to the panel (no yes/no question). Fully quit Codex, start it,
       new chat **in the same project folder**: `Show my last Code Lens board` → the same board opens and the agent
       does not run git. In a chat without a folder the agent asks which project, or names the project it opened.
2. [ ] **Claude Desktop:** Settings → Desktop app → Extensions → Manage → uninstall every older Code Lens entry →
       Advanced settings → Extension Developer → Install Extension… → `CodeLens.mcpb` (version 0.7.2). Repeat the same two requests in the regular chat and in
       the Code tab; expect the same panel and the same reopen after a full restart.
- [ ] Optional: `Make an extended Code Lens board of my changes` → side frame on the left (or an honest "no classes" note
      for plain functions); a normal request stays compact.
- [ ] Plain functions without classes (e.g. `cart.js`): the first `show_board` succeeds; cards are grouped as `cart`.

## GitHub release

- [ ] Tag `v0.7.2`, title "Code Lens 0.7.2", body from `docs/release-notes-0.7.2.md`.
- [ ] Upload from `release-assets/` with exactly these names: `CodeLens-Codex-0.7.2-Direct.zip`, `CodeLens.mcpb`,
      `CodeLens-Codex.zip`, `CodeLens-Viewer.html`, `SHA256SUMS.txt`. Binaries are never committed to Git.
- [ ] After publishing: open both README download links
      (`https://github.com/Kanoel7/codelens/releases/download/v0.7.2/...`) and compare `Get-FileHash` with `SHA256SUMS.txt`.
