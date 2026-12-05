---
Title: Probe 01 - Rust to wasm32 feasibility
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
Summary: "object + iced-x86 compiled to wasm32: 132 KB gzipped, 18.6 ms to analyze demo:proto"
LastUpdated: 2026-12-05T14:10:00-05:00
WhatFor: "Evidence that the object/disassembly layer can run in a browser without Python"
WhenToUse: "Before choosing crates for rewb-core or questioning the wasm size/speed budget"
---

# 01 — Rust → wasm32 feasibility probe

Question: can the parts of `binqlib`/`ninqlib` that use LIEF and Capstone (object
parsing, section entropy, symbols, disassembly, a whole-binary call sweep) run as a
plain `wasm32-unknown-unknown` module that a browser or Node can load without
Python?

What it does (`src/lib.rs`):

- parses an object file with the `object` crate (ELF / Mach-O / PE readers enabled);
- lists sections with Shannon entropy (what `ninqlib/ops_ui.py: entropy()` computes);
- lists defined text symbols (what `Binary.functions` gives for a non-stripped ELF);
- disassembles one function with `iced-x86` (Intel syntax, like `listing.asm()`);
- sweeps every function for direct near calls (the first half of `ninqlib/index.py`).

It exports a raw C ABI (`rewb_alloc`, `rewb_free`, `rewb_analyze`) so no
`wasm-bindgen` CLI is needed; `run.mjs` loads the module in Node.

## Reproduce

```sh
cc -O1 -U_FORTIFY_SOURCE -D_FORTIFY_SOURCE=0 -fno-builtin-memcpy -fno-inline -fno-jump-tables \
   -fcf-protection=none -fno-omit-frame-pointer -g0 -fno-asynchronous-unwind-tables \
   -o fixtures/proto ../../../../../../../imports/epson-driver-2026-12-05/tests/fixtures/ninq/demos/proto.c
cargo build --release --target wasm32-unknown-unknown
node run.mjs target/wasm32-unknown-unknown/release/rewb_feasibility.wasm fixtures/proto crc16 > out-proto.json
```

(The compiler flags are `ninqlib/demos.py: FLAGS`, so `fixtures/proto` is the same
program the bench calls `demo:proto`.)

## Result (2026-12-05, rustc 1.88.0, node v24.18.0, Linux x86-64)

| measure | value |
|---|---|
| `.wasm` size (opt-level "s", LTO, stripped) | 426,949 bytes |
| gzip -9 | 131,661 bytes |
| instantiate | 2.9 ms |
| `rewb_analyze` on `demo:proto` (first call) | 18.6 ms |
| format / arch / entry | Elf / X86_64 / 0x1090 |
| sections, functions | 30, 17 (matches `nm --defined-only` text symbols) |
| first listing lines of `crc16` | `test esi,esi`, `jle short 1286h`, … (same instructions as `objdump -d -M intel`) |
| direct calls found | 13; 4 to named local functions, 9 to PLT stubs shown as `sub_…` |

Finding: PLT stubs are not named by `object`'s symbol table. The port needs the
equivalent of `binqlib/elf.py: ElfBinary.stubs()` / `pointer_imports()` (map PLT
slots to relocation symbols) before call targets read like ninq's (`printf`, …).

`out-proto.json` is the captured output.
