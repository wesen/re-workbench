# AGENTS.md — re-workbench (REWB)

This repository turns the ninq reverse-engineering bench (a Python server, QuickJS scripts and a browser page;
imported under `imports/epson-driver-2026-12-05/`) into a **frontend-only** Vite app: React + Redux Toolkit/RTK
Query on the page, the server's role in a Web Worker, scripts in QuickJS compiled to WebAssembly, and the binary
analysis in Rust compiled to WebAssembly. Ticket: `REWB-001` in
`ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/`. Start
there: `index.md`, the intern guide in `design-doc/`, the task list `tasks.md`, and the diaries in `diary/`.

## The diary is mandatory

Every agent that works in this repository keeps a diary while it works — the main agent and every subagent.
No exceptions: a change without a diary entry is not finished.

- **Main agent:** `ttmp/2026/12/05/REWB-001--*/diary/01-investigation-diary.md`.
- **Each subagent:** its own separate file, `ttmp/2026/12/05/REWB-001--*/diary/NN-diary-<role>.md` (next free
  number, a short role slug such as `p2-loader` or `cosplay-intern`). Create it with
  `docmgr doc add --ticket REWB-001 --doc-type diary --title "Diary: <role>"` (then rename the file to that
  pattern if docmgr names it differently) and never write into another agent's diary.
- A subagent commits its own diary together with its work.
- Write entries as you go, not at the end. Record failures promptly with the exact command and the exact
  relevant error text. Never invent output.
- Quote the user's request verbatim the first time it appears; later steps link to that step.
- Keep historical entries intact; correct them only with an attributed note.

Each numbered step uses this format (start with one or two prose paragraphs; write "N/A" for a section that
does not apply):

```markdown
## Step N: Descriptive title

One or two short paragraphs explaining intent, change and outcome.

### Prompt Context
**User prompt (verbatim):** "..." (or: see Step N)
**Assistant interpretation:** What is being requested.
**Inferred user intent:** Intended outcome and reason.
**Commit (code):** hash — "message" (when available)

### What I did
### Why
### What worked
### What didn't work
### What I learned
### What was tricky to build
### What warrants a second pair of eyes
### What should be done in the future
### Code review instructions
### Technical details
```

Routine, successful checkpoints (a publish, a validation with no surprises) may use the short form:
`## Step N: title`, a prose paragraph, then `### Evidence and commits`, `### Noteworthy decisions or failures`,
`### Remaining requirements and next action`.

## Repository rules

- **`imports/` is read-only upstream code.** `imports/epson-driver-2026-12-05/` is the Python original: read it,
  run it (for recordings), import its JavaScript into the web app (aliases `@ninq`, `@binq`), but change it only in
  a commit that says why. Running it must not modify it either (`tools/golden/prepare.sh` syncs with
  `uv sync --frozen` for that reason).
- **The app is frontend only** (decision D12 in the guide): no backend, no proxy, no Python at run time. The Python
  original is used only at development time, to record golden files. The one exception is running real programs
  (gdb, the vendor engine as an oracle, printing, installing): an optional local runner (D15, not built yet). The
  app must work fully without it.
- **Golden files** (`golden/ws/*.json`, `golden/bundle/`) are recordings of the original, made by
  `tools/golden/prepare.sh` (fresh clone) or `tools/golden/record.py`. Commit them when they change on purpose;
  the port is tested against them, not against expectations derived by hand.
- Downloaded archives and binaries are untrusted input: parse them, never run tools from inside their folders.
  Run Python that reads them with `-I`.
- Do not commit build outputs or local state: `build/` (the original's state folder, toy driver, logs),
  `.venv-golden/`, `node_modules/`, `web/dist/`, `.playwright-mcp/`, `*.tsbuildinfo`.
- Commit at coherent, validated boundaries with a message that says what and why (`REWB-001 …`). Small focused
  commits are fine; validation is done at feature boundaries, not for every commit. Record the commit hash in
  the next diary step.

## Working on the app

```sh
cd web
pnpm install
pnpm dev                 # http://localhost:5173/#first-bench
pnpm test                # vitest: conformance against golden/, worker App, cache helpers
pnpm typecheck           # tsc -b
```

- The page: `web/src/ui/` (React), `web/src/app/` (Redux, RTK Query over the worker), `web/src/legacy/` (the
  original widgets behind a bridge). The worker: `web/src/worker/` (router, App, runner, host, QuickJS, VFS).
- `window.__rewb` exposes `{ store, S, bridge, client }` for tests and the console.
- Browser checks use Playwright against `pnpm dev`; keep screenshots in `.playwright-mcp/` (ignored).

## Agents testing the app and the guide

Subagents (for example Pi with `lunaroute/deepseek-4.1-flash`) can be launched to use the guide or the app as a
newcomer would. Brief them with the task and the files to read, not with the expected answer; each one keeps its
own diary (above). See the playbooks in `~/code/wesen/go-go-golems/go-go-parc/Research/playbooks/` (Pi subagents
handbook; comparing coding-agent configurations).
