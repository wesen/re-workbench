# web/ — the standalone ninq bench (React + Redux Toolkit + RTK Query, Vite)

Phase 0 of REWB-001 (see `ttmp/2026/12/05/REWB-001--…/design-doc/01-…md`, Part II and Section 23).

```sh
pnpm install
pnpm dev            # http://localhost:5173/#first-bench
pnpm test           # vitest: wire() against the Python original, App replay, cache helpers
pnpm build          # static files in dist/ (no backend)
```

What runs where:

- `src/ui/` — the page in React: top bar, menus, dock (splits, tabs, drag-to-dock, resize), drawers.
- `src/app/` — Redux: `benchApi` (RTK Query over the worker), `pageSlice` (actions in flight, focus, toasts),
  `store.ts` (selectors: `selectLocal` = the worker's state with in-flight actions applied, `selectView`).
- `src/worker/` — the bench worker, the port of `server.py`: `router.ts` (same routes), `app.ts` (App), `history.ts`,
  `wire.ts`. Phase 0 replays runs from `../golden/` instead of running scripts.
- `src/legacy/` — the original widget renderers: `widgets.js` imported as is, `coreWidgets.js` generated from
  `app.js` by `scripts/extract-legacy.mjs`, and `bridge.ts` (what they need from the page). They are converted to
  React components one at a time.
- `store.js`, `shapes.js`, `widgets.js` and `app.css` are imported read-only from `../imports/epson-driver-2026-12-05/`
  (alias `@ninq`).

Golden recordings: `../tools/golden/record.py` (see its docstring and the guide's Section 21).
