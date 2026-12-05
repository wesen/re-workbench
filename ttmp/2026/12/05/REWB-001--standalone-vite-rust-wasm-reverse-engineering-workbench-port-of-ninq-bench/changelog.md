# Changelog

## 2026-12-05

- Initial workspace created

## 2026-12-05

Imported the ninq/binq workbench snapshot (75ad554 + working tree) into imports/; mapped the system; ran two probes (Rust->wasm32 object+iced-x86: 132 KB gz, 18.6 ms on demo:proto; rewrite.js pure() is not a sandbox); wrote the intern guide with decisions D1-D11 and phases P0-P6

### Related Files

- /home/manuel/code/wesen/2026-12-05--re-workbench/imports/README.md — Import provenance

## 2026-12-05

Recorded decision D12 (frontend only: static Vite build, no backend, no Python companion; the agent calls the Anthropic API directly with the user's key) at the user's request; closed the desktop/companion open questions

### Related Files

- /home/manuel/code/wesen/2026-12-05--re-workbench/ttmp/2026/12/05/REWB-001--standalone-vite-rust-wasm-reverse-engineering-workbench-port-of-ninq-bench/design-doc/01-intern-guide-architecture-analysis-and-implementation-plan-for-the-standalone-vite-rust-wasm-workbench.md — D12 and Section 22 updated

## 2026-12-05

Uploaded the guide + diary bundle to reMarkable: /ai/2026/12/05/REWB-001/REWB-001 Frontend RE Workbench Intern Guide

## 2026-12-05

P0 done: web/ (Vite + React + Redux Toolkit/RTK Query) with a bench worker that replays golden recordings of all 40 presets; legacy widgets behind a bridge; 92 vitest tests; golden recorder and prepare.sh. Guide: D10 rewritten (React/RTK Query), D13 all presets, D14 debugger on an emulator; P0 marked done.

### Related Files

- /home/manuel/code/wesen/2026-12-05--re-workbench/tools/golden/record.py — Golden recorder
- /home/manuel/code/wesen/2026-12-05--re-workbench/web/src/app/benchApi.ts — RTK Query over the worker
- /home/manuel/code/wesen/2026-12-05--re-workbench/web/src/worker/app.ts — Bench worker App (replay)

## 2026-12-05

P1 first part (52cef3a): scripts run in QuickJS in the worker (Runner, BenchHost, App ported); 9 ninq/fmt presets computed live match the recordings tile for tile, hash included; the other 31 are replayed with a stated reason; script editing and new workspaces on the page; bundle.pack; release-sync wasm only. Also: AGENTS.md, first commits on rewb-001/standalone-port.

### Related Files

- /home/manuel/code/wesen/2026-12-05--re-workbench/web/src/test/live.test.ts — conformance against the recordings
- /home/manuel/code/wesen/2026-12-05--re-workbench/web/src/worker/app.ts — App port (server.py) with replay fallback
- /home/manuel/code/wesen/2026-12-05--re-workbench/web/src/worker/host.ts — BenchHost door
- /home/manuel/code/wesen/2026-12-05--re-workbench/web/src/worker/runner.ts — Runner port (bench.py)

## 2026-12-05

P1b: lzma/xz/bz2 codecs in Rust (rust/rewb-wasm) against 38 vectors recorded from the original; docs conformance test. Cosplay round 1 (Pi + DeepSeek 4.1 Flash, low/high): eval() ported and merged (hidden suite 15/15), intern answers 9.0/9.5 of 10; guide, index and README fixed where the agents stumbled.
