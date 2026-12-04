# Contributing to Code Lens

Thanks for your interest!

- **Ideas and bugs:** open an issue. For a bug, describe the client (Codex Desktop, Claude Desktop chat or Code tab),
  the request you sent and what you saw; a `CL-…` code from the panel helps. Never attach real source code, private
  boards, tokens or `.env` files; use a small synthetic example.
- **Code changes:** fork the repository, work in a branch of your fork, and open a pull request against `main`.
  Write access to this repository is not granted to contributors.
- **Review:** every change to `main` goes through a pull request. External changes reach `main` only after approval by
  the owner, [@Kanoel7](https://github.com/Kanoel7).
- **Before you open a PR:** `npm ci`, `npm run build`, `npm test` and, if you touched the view, `npm run test:e2e`.
  Keep the board format and the Code Map view unchanged unless the PR is about that, and update docs with behaviour
  changes. See [docs/development.md](docs/development.md).

By contributing you agree that your contribution is licensed under the [MIT License](LICENSE) of this project.
