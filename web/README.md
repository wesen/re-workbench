# web/ — the standalone ninq bench (React + Redux Toolkit + RTK Query, Vite)

Phases 0 and 1 of REWB-001 (see `ttmp/2026/12/05/REWB-001--…/design-doc/01-…md`: Part II for the design, Section 20 for the phases).

```sh
pnpm install
pnpm dev            # http://localhost:5173/#first-bench
pnpm test           # vitest: live benches against the recordings, wire(), App, cache helpers
pnpm build          # static files in dist/ (no backend)
```

What runs where:

- `src/ui/` — the page in React: top bar, menus, dock (splits, tabs, drag-to-dock, resize), drawers.
- `src/app/` — Redux: `benchApi` (RTK Query over the worker), `pageSlice` (actions in flight, focus, toasts),
  `store.ts` (selectors: `selectLocal` = the worker's state with in-flight actions applied, `selectView`).
- `src/worker/` — the bench worker, the port of `server.py` and `bench.py`: `router.ts` (same routes), `app.ts`
  (App: runs, actions, history, the job queue), `runner.ts` (Runner: one script run, builder tiles, refresh),
  `host.ts` (the door `__host(json)`: `ui_*`, `fmt_*`, `param`, `require`), `qjs.ts` (QuickJS, release-sync wasm),
  `tools.ts` (store.js/shapes.js in their own QuickJS context, `.state({...})` in scripts), `vfs.ts` (files in
  memory below `/ninq-state`), `codec.ts` (zlib/deflate/gzip with pako; lzma/xz/bz2 through `rewb.ts`, the Rust module `wasm/rewb_wasm.wasm` built from `rust/rewb-wasm` by `rust/build.sh`), `engine.ts` (plans; no ops ported yet),
  `workspaces.ts`, `bundle.ts`. A bench whose tiles need engine ops (or files of the recording machine) is
  replayed from `../golden/ws/<name>.json`, and says why (`replay.missing`).
- `src/legacy/` — the original widget renderers: `widgets.js` imported as is, `coreWidgets.js` generated from
  `app.js` by `scripts/extract-legacy.mjs`, and `bridge.ts` (what they need from the page). They are converted to
  React components one at a time.
- `store.js`, `shapes.js`, `widgets.js` and `app.css` are imported read-only from `../imports/epson-driver-2026-12-05/`
  (alias `@ninq`).

Golden recordings: `../tools/golden/record.py` (see its docstring and the guide's Section 21). The files runs read
(`../golden/bundle/state/`) reach the worker as one file, `bundle.pack` (`vite.config.ts: bundlePack()`): one
request, and no server sends a `.gz` with `Content-Encoding: gzip`.
