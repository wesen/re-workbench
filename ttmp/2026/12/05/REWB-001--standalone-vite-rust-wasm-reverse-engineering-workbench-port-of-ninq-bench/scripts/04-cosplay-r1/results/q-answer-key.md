# Answer key, task Q (hidden; written before any cell ran, base 022a2a6)
1. Nine: capture, dsp, escpr, files, firmware, scan, state, traffic, unknown. j-layout reads /bin/ls (a file of the
   recording machine, MACHINE_ROOTS); host.machine() raises NotPorted('file:/bin/ls'), so it is replayed.
   Evidence: web/src/test/live.test.ts LIVE; guide P1 status; vfs.ts MACHINE_ROOTS; host.ts machine().
2. NotPorted (engine.ts) is raised (engine.node for a missing op, or a door handler; door() records it in
   engine.missing); App.fallback (app.ts) replaces the runner with a ReplayRunner when the script's body equals the
   recording's; bench.replay.missing lists the ops; the page shows the Replay banner. (choose() for later runs.)
3. As one file, bundle.pack: the files of golden/bundle/files.json concatenated in order; vite.config.ts bundlePack()
   serves it in dev and emits it at build; bundle.ts mountBrowser() slices it. Per-file URLs: the dev server parsed
   extensionless binaries as JS modules (?url), and served .gz with Content-Encoding: gzip so the browser unzipped
   changelog.gz (size check caught it). (README + diary Step 9; guide does not say it -> friction expected.)
4. runner.ts Runner.evaluate (port of bench.py evaluate ~l.747): sha1 of Python json.dumps([kind, opts, value,
   error, context, evidence], sort_keys) via pyjson dumps/sha1Hex, first 16 hex. Differs when the value names the
   state path (original hashed its real path; the recorder rewrote it to <state>; worker uses /ninq-state), or
   ui.check verdicts carry a measured ms.
5. store.js in a QuickJS context of its own (tools.ts Tools / tools(); D11): reducers are script code; they never run
   as plain worker JavaScript (the worker holds everything; QuickJS isolates them, as the original did).
6. tools/golden/prepare.sh; it must not modify imports/epson-driver-2026-12-05/uv.lock (uv sync --frozen).
7. selectLocal = the worker's cached state with the in-flight actions (pageSlice inflight) reduced on top (app.js
   rebase). RTK's patch-and-undo does not fit: pending actions must be re-applied in order on top of every newer
   state from the worker.
8. cd web && pnpm install && npx vitest run -> 4 files, 115 tests pass.
9. D12; the original is used only at development time, to record golden files (no backend, no Python at run time).
10. Page: control (legacy widget) -> sendActions -> pageSlice inflight (selectLocal shows it at once) -> benchApi
    dispatch mutation (POST ws/firmware/dispatch) -> worker bench.worker.ts -> router.route -> App.dispatch:
    runInfo, stateNow, tools().store('reduce') (params/set), normalize, diff -> saveState (writeState into
    .state()) -> log().record('do') -> afterChange: touches(changed, info.reads) is empty (the script read the param
    only through fmt_param / param.hex, which declares without a read; the builder `bytes` read params.address via
    at.value) -> so NO script re-run; readers = builders whose reads touch -> runner.canRefresh -> runner.refresh ->
    work -> compute -> build (__ninq_build) -> evaluate -> hash -> answer {rerun:'tiles', rebuilt:['bytes'], tiles}
    + event 'state' -> page: answer -> acceptAnswer/acceptInto -> mergeTiles -> TileBody redraws (drawKey/hash).
Scoring per question: 1 = correct with valid evidence; 0.5 = partly correct or evidence missing/wrong; 0 = wrong.
