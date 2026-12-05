---
Title: Probe 06 - a synchronous ws handler inside eval()
Ticket: REWB-001
Status: active
Topics:
    - frontend
    - reverse-engineering
DocType: reference
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://web/src/worker/host.ts
      Note: BenchHost.door, the synchronous door do_ws is called through
    - Path: repo://web/src/worker/app.ts
      Note: the ws stub this probe replaces
ExternalSources: []
Summary: "A synchronous App.ws handler is reached through the QuickJS door, and a fresh Runner runs inside it"
LastUpdated: 2026-12-05T16:40:00-05:00
WhatFor: "The assumption behind design-doc/07-cosplay-D-design.md"
WhenToUse: "When porting do_ws/do_wss or changing the door"
---

# cosplay-D (round 2): probes and recordings for `workspace.*` in eval() and `POST /state`

`01-probe-sync-ws.test.ts` proves the one structural assumption of the design
(`design-doc/07-cosplay-D-design.md`): `BenchHost.do_ws` is called synchronously through the QuickJS door while a
snippet runs, so the App's `ws` handler must answer with a value, and it may run a *fresh* `Runner` inside that call.

Run it as the previous probe was run:

```sh
cp ttmp/2026/12/05/REWB-001--*/scripts/06-cosplay-D-ws/01-probe-sync-ws.test.ts web/src/test/probe.test.ts
cd web && npx vitest run src/test/probe.test.ts --silent=false
rm web/src/test/probe.test.ts
```

## What it showed (observed, 2026-12-05)

```
name => {"value":"state","logs":[],"changed":[],"ms":180,"evidence":null}
run => {"value":{"problem":null,"errors":{}},"logs":[],"changed":[],"ms":450,"evidence":null}
script/state => {"value":[6180,["events","layout","nav","params","selection","settings","tasks"]],"logs":[],"changed":[],"ms":139,"evidence":null}
one eval, all ops => {"value":["state",null,7,6180],"logs":[],"changed":[],"ms":651,"evidence":null}
```

- A synchronous `App.ws` hook is reached through `BenchHost.door` (`seen` lists `name`, `run`, `script`, `state`).
- `new Runner(app, name).run(source, overlay, null, 0)` runs synchronously inside the door and does not disturb the
  eval's own host: the last line is one snippet that calls `workspace.name()`, `workspace.run()`,
  `workspace.state()` and `workspace.script()` and answers all four correctly.

`02-record-ws.py` and `03-answers.json` (the recorded answers from the Python original) arrive with the
implementation turn.
