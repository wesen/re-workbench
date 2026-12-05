# Your task in re-workbench (REWB)

## Orientation

This repository turns a reverse-engineering bench (a Python server, QuickJS scripts and a browser page, imported read-only under `imports/epson-driver-2026-12-05/`) into a frontend-only Vite app: React and Redux Toolkit on the page, the server's role in a Web Worker, scripts in QuickJS compiled to WebAssembly. Your git worktree is the current directory, on its own branch. Read `AGENTS.md` first: its rules apply to you. Then the ticket `ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/` (`index.md`, the intern guide in `design-doc/`, `tasks.md`, the diary in `diary/`).

You are a subagent with the role slug `cosplay-<ID>`. Your diary is `ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/diary/02-diary-cosplay-<ID>.md`; create it as AGENTS.md says and keep it as you work, in its step format.

## Repository facts

- **Build and test:** `cd web && pnpm install --frozen-lockfile --offline` once. Then `npx tsc -b` (type check) and `npx vitest run src/test/<file>.test.ts` for one file; the whole suite (`npx vitest run`, about 15 seconds) before your last commit.
- **The Python original** is not set up in your worktree and you do not need to run it: read its source under `imports/`.
- **Scripts:** put any probe or temporary program you write in the ticket's `scripts/` directory, named `NN-cosplay-<ID>-<name>` with the next free number, and commit it.
- **Commits:** commit on your current branch, as you go, with messages starting `REWB-001 cosplay-<ID>:`, so that your last commit holds your finished work. Do not push. Never use `git stash`.
- **Outside your worktree,** use nothing: do not read other branches, other worktrees, the main checkout of this repository, or other agents' diaries.

## Final message

Report: what you did, the files you changed or added, the checks you ran with their results, and your last commit hash.

