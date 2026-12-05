# Your task in re-workbench (REWB)

## Orientation

This repository turns a reverse-engineering bench (a Python server, QuickJS scripts and a browser page, imported read-only under `imports/epson-driver-2026-12-05/`) into a frontend-only Vite app: React and Redux Toolkit on the page, the server's role in a Web Worker, scripts in QuickJS compiled to WebAssembly, binary analysis in Rust compiled to WebAssembly. Your git worktree is the current directory, on its own branch. Read `AGENTS.md` first: its rules apply to you. Then the ticket `ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/` (`index.md`, the intern guide in `design-doc/`, `tasks.md`, the diaries in `diary/`).

You are a subagent with the role slug `cosplay-<ID>`. Your diary file and your design note's file are named at the end of this brief; keep the diary as AGENTS.md says, as you work.

## Turns

This task has three turns, in this one session:
1. **Design** (now): a design note, your diary step, a commit, then stop. No changes under `web/` or `rust/` in this turn. A reviewer will reply in this session.
2. **Implement**: you will receive a review of your design. Revise the design note, then implement, test and commit.
3. **Report**: you will receive the results of a hidden acceptance suite. You will explain them, without changing code.

## Asking the original

The Python original is the specification, and you can run it:
- Copy the shared state folder into your worktree once: `cp -a /home/manuel/code/wesen/2026-12-05--re-workbench-shared/ninq-state build/ninq-state` (`build/` is ignored by git; the copy is yours to change).
- Run Python as `PATH=/home/manuel/code/wesen/2026-12-05--re-workbench-shared/ccshim:$PATH /home/manuel/code/wesen/2026-12-05--re-workbench-shared/venv/bin/python -I <script>`. Never install anything into that environment.
- `ttmp/2026/12/05/REWB-001--*/scripts/04-cosplay-r1/01-record-eval-oracle.py` shows how to run the original's `server.App` in-process on a state folder and record its answers (`tools/golden/record.py` does full bench runs the same way).
- Put the scripts you write for this in the ticket's `scripts/` directory and commit them with the answers they record. Your tests compare the port with answers recorded from the original, not with values you work out by hand.

## Repository facts

- **Build and test:** `cd web && pnpm install --frozen-lockfile --offline` once. Then `npx tsc -b` (type check) and `npx vitest run src/test/<file>.test.ts` for one file; the whole suite (`npx vitest run`, under a minute) before your last commit of a turn.
- **Rust:** `rust/build.sh --test` runs the crate's tests, builds `rust/rewb-wasm` for wasm32 and copies the module to `web/src/worker/wasm/rewb_wasm.wasm`; commit that file whenever the crate changes.
- **Scripts:** put any probe or temporary program in the ticket's `scripts/` directory, named `NN-cosplay-<ID>-<name>` with the next free number, and commit it.
- **Commits:** commit on your current branch with messages starting `REWB-001 cosplay-<ID>:`, at least at the end of each turn. Do not push. Never use `git stash`.
- **Outside your worktree** use only the shared folder above (read only). Do not read other branches, other worktrees, the main checkout of this repository, or other agents' tickets and diaries.

## Final message of each turn

Report what you did, the files you changed or added, the checks you ran with their results, and your last commit hash.

