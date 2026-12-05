---
Title: Probe 02 - rewrite.js pure() is not a sandbox
Ticket: REWB-001
Status: active
Topics:
    - wasm
    - rust
    - reverse-engineering
DocType: reference
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "pure() accepts a reducer that reaches the Function constructor"
LastUpdated: 2026-12-05T14:10:00-05:00
WhatFor: "Evidence behind design decision D11"
WhenToUse: "When deciding where script reducers may run"
---

# 02 — Is `rewrite.js: pure()` a sandbox?

Runs the real `pure()` from the imported sources in a Node `vm` context on three reducers.

```sh
I=../../../../../../../imports/epson-driver-2026-12-05/tools/ninqlib/js
node pure.mjs $I/vendor/acorn.js $I/rewrite.js
```

Result (2026-12-05, node v24.18.0):

```
(list, a) => [...list, a].slice(-limit) => {"shipped":"(list, a) => [...list, a].slice(-limit)","problems":["'limit'"]}
(s, a) => s.constructor.constructor('return this')() => {"shipped":"(s, a) => s.constructor.constructor('return this')()","problems":[]}
(s, a) => fetch('x') => {"shipped":"(s, a) => fetch('x')","problems":["'fetch'"]}
```

The second reducer reaches the `Function` constructor and passes the check: `pure()` is a purity
check (it catches mistakes), not a sandbox. See design doc decision D11.
