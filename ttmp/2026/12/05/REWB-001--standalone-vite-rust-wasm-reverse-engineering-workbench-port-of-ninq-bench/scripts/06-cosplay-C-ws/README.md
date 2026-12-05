---
Title: Probe 06 - nesting a QuickJS runtime inside a host callback
Ticket: REWB-001
Status: active
Topics:
    - frontend
    - reverse-engineering
DocType: reference
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://web/src/worker/qjs.ts
      Note: Js, the QuickJS wrapper the probe uses
    - Path: repo://web/src/worker/tools.ts
      Note: the one Tools context, called from inside the callback
ExternalSources: []
Summary: "A host callback can synchronously create and run a second QuickJS runtime, run its promise jobs, and call the shared Tools context"
LastUpdated: 2026-12-05T16:44:00-05:00
WhatFor: "Evidence behind design decision 'sync cores' in design-doc/06-cosplay-C-design.md"
WhenToUse: "Before making workspace.* (do_ws) work inside eval(), which needs a nested Runner.run from inside a door call"
---

# cosplay-C: can a door call run another QuickJS runtime?

`do_ws` must answer from inside a `__host` callback, i.e. while one QuickJS runtime is suspended in a
WebAssembly→JS call. A nested `App.run(name, nested=True)` creates a second `Runner`, hence a second
`BenchHost`, hence a second `Js`, and calls the shared `tools()` context — all synchronously. This probe
checks that the platform allows it.

`nested-qjs-probe.test.ts` was run as `web/src/test/probe-c.test.ts` and then removed from
`web/src/test/`; it is kept here so the observation can be reproduced:

```sh
cp <ticket>/scripts/06-cosplay-C-ws/nested-qjs-probe.test.ts web/src/test/probe-c.test.ts
cd web && npx vitest run src/test/probe-c.test.ts
rm web/src/test/probe-c.test.ts
```

## What the probe showed (observed, not expected)

```
$ npx vitest run src/test/probe-c.test.ts
 Test Files  1 passed (1)
      Tests  2 passed (2)
```

- A `Js` host callback (called from `outer.exec`) can create a second `Js`, `exec` into it, read its
  globals and `dispose()` it, all before returning to the outer runtime. The outer runtime is unharmed.
- The same callback can call `tools().bench(source)` — the shared `Tools` context — and gets its answer.
  So `Tools` being a singleton does not make a nested call unsafe: it is not executing while a door
  callback of another runtime runs.
- `second.runJobs()` inside the callback resolves the inner runtime's promise jobs (the inner `__p` was 2).
- Values crossing `addCallable` come back as strings (`x` was `"{\"ok\":true}"`); this was my first
  expectation's error, not a platform limit.
