# Tasks

## TODO
- [x] Probe iced-x86 against Capstone on every instruction of the bundled programs; decide the decoder (iced + adapter) <!-- t:evyv -->
- [x] Record the original's analysis per function (tools/golden/record_code.py -> golden/code.json) <!-- t:mebo -->
- [x] Port names, expressions, state, lifter, flow, callee checks, index and listings to rust/rewb-wasm; rewb_ask <!-- t:gu1o -->
- [x] Test every recorded answer (tests/code.rs: 1,731 answers) <!-- t:uqwq -->
- [x] Ops in the worker (ops_code.ts): bin.fn/fns/at, fn.info/il/cfg/context/callers/callees, graph.edges/paths, value.rows/logic/choose <!-- t:jzql -->
- [x] Presets live: agent, callgraph, cfg, describe, first-bench, frames, il-levels, navigate, shared-cursor, side-by-side, spreadsheet, stream <!-- t:1cem -->
- [x] Design doc (decode, index, lift, flow, listings; Rust/TS split; interfaces; tests) <!-- t:mgyi -->
- [ ] struct: types.declare/types.get (C types) — not in this ticket's scope <!-- t:iirg -->
- [ ] arm64 (lift_arm64.py) and Mach-O analysis <!-- t:zz6s -->
- [ ] bin.calls (event patterns, match.py) for copies and patch-diff <!-- t:dy6j -->
