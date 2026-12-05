# re-workbench (REWB)

A frontend-only port of the **ninq bench**, a reverse-engineering workbench in which a JavaScript workspace script
asks questions about compiled programs and binary data and the page shows the answers as a dock of tiles (tables,
hex views with decoded fields, graphs, listings, sequence diagrams), each answer with its evidence.

The original (`imports/epson-driver-2026-12-05/`, read-only) is a Python server, QuickJS scripts and a browser page.
This port is a static Vite app:

| Original | Port |
|---|---|
| Python HTTP server (`server.py`, `bench.py`) | a module Web Worker that answers the same routes over `postMessage` (`web/src/worker/`) |
| QuickJS through the Python binding, one door `__host(json) → json` | QuickJS compiled to WebAssembly (`quickjs-emscripten`, sync variant), the same door, the original's JavaScript libraries loaded unchanged |
| Python plan engine and analysis (LIEF, Capstone, …) | a TypeScript plan engine (`engine.ts`) and a Rust crate compiled to wasm32 with a C ABI (`rust/rewb-wasm`: lzma/xz/bz2 codecs, ELF sections and bytes) |
| Vanilla JS page | React + Redux Toolkit / RTK Query (`web/src/ui`, `web/src/app`); the original widgets behind a bridge (`web/src/legacy`) |

## Status

- All 40 presets open in the browser. 9 compute from source and match the original tile for tile, hashes included.
  The rest replay the original's recording (a "Replay" banner names the missing engine ops) until their ops are
  ported.
- Live and tested against answers recorded from the original:
  - `eval()`, with `workspace.*` and `workspaces.*`;
  - `POST ws/<name>/state`;
  - dispatch, undo, redo and restore;
  - paged tile queries;
  - `bin.open`, `bin.sections`, `bin.bytes` and the row and value ops on ELF files.
- Not yet built:
  - persistence (OPFS);
  - producers;
  - disassembly, lifting and flow;
  - the agent;
  - the optional local runner for gdb, the vendor engine and printing (decision D15).

## Run

```sh
cd web
pnpm install
pnpm dev          # http://localhost:5173/#first-bench
pnpm test         # vitest: conformance against golden/, the worker App, the cache helpers
pnpm typecheck    # tsc -b
pnpm build        # static site in web/dist
rust/build.sh --test   # rebuild web/src/worker/wasm/rewb_wasm.wasm (committed) and run the crate's tests
```

`tools/golden/prepare.sh` re-records `golden/` from the Python original, from a fresh clone. This is for development
only; the app never runs Python.

## Documentation

Ticket `REWB-001` in `ttmp/2026/12/05/REWB-001--…/`:
- the intern guide (`design-doc/01-…`): the original's architecture, the decisions D1–D15, interfaces and phases;
- the diaries (`diary/`);
- the task list;
- the reports on the agent experiments (`reference/01`, `reference/02`). Cheap coding agents ported parts of the
  bench and used it, and they were judged blind against recordings of the original.

`AGENTS.md` has the rules for agents working in this repository.
