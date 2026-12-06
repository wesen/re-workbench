# Changelog

## 2026-12-05

- Initial workspace created

## 2026-12-06

x86-64 analysis in rust/rewb-wasm (iced-x86 + Capstone adapter; names, expressions, state, lifter, flow, callee checks, index, listings) behind rewb_ask; matches all 1,731 recorded answers in golden/code.json (f82da12, 62488d4)

### Related Files

- rust/rewb-wasm/src/lib.rs — rewb_ask
- rust/rewb-wasm/tests/code.rs — tests against golden/code.json

## 2026-12-06

ops_code.ts: bin.fn/fns/at, fn.info/il/cfg/context/callers/callees, graph.edges/paths, value.rows/logic/choose; twelve presets compute in the browser: agent, callgraph, cfg, describe, first-bench, frames, il-levels, navigate, shared-cursor, side-by-side, spreadsheet, stream (36a2485, dae4162)

### Related Files

- web/src/worker/ops_code.ts — the engine's ops over the analysis

## 2026-12-06

Design doc written: the original's pipeline, the Rust/TS split, rewb_ask and the ops, expression order, tests, status
