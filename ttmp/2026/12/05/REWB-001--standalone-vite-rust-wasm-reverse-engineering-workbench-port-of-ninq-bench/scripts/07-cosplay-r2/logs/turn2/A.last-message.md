All checks are green and the tree is clean. Final report:

## What I built

**The review, checked against the original before acting.** Three claims verified with the original (`probe` run of `server.App`): `.eh_frame_hdr` of proto/proto-stripped/shapes has entropy `3.0` (three occurrences in my own recording); a tile whose plan is `bin(path)` answers `A ElfFile has no printed form`; `b.bytes('0x1000', 100000)` is *clamped* to 65536 and fails on the address, not the size. All three accepted, and the cuts (`value.logic`/`value.not`, `sha256`, the toy driver in the domain) accepted.

| File | What |
| --- | --- |
| `rust/rewb-wasm/src/elf.rs` (new) | ELF64 section headers (with `.shstrtab`, extended numbering) and `PT_LOAD` segments; `read` needs the whole range inside one segment and pads to `p_memsz` (macho.py); files held **per table** |
| `rust/rewb-wasm/src/lib.rs` | ABI `rewb_table` / `rewb_open` (handle + `{arch, sections}` in one answer) / `rewb_read` / `rewb_drop`; test `sections_as_the_original_answers` reading `golden/sections.json` |
| `web/src/worker/ops.ts` (new) | engine.py's ops: `bin.open` (resolve → machine check → `may_read`), `rows.where/first/map`, `value.prop`, `value.eq/ne/lt/le/gt/ge` (address-as-number rule), the `Bin` value |
| `web/src/worker/ops_ui.ts` (new) | ops_ui.py's `entropy()` (Counter order, `round(x,3)`, `-0.0`), `kind_of()`, `bin.sections`, `bin.bytes` (size clamped) |
| `web/src/worker/{engine,pyjson,runner,host,protocol,rewb,app}.ts` | one `OPS` table, `Engine.host/files/apply/uses/json`, `PyFloat` + `plainNumbers` (hash with markers → page gets plain numbers), `NotPorted` moved to protocol.ts, `big()` no longer turns a `Number` into `{}`, `App.choose(force)` tries a replayed bench live again |
| `web/src/test/sections.test.ts` (new), `golden/sections.json` | 14 recorded workspaces, compared field by field **and by recorded hash**; plus the shipped `sections` bench going live after Controls choose `demo:dwx` |
| ticket | design note + "Revision after review" (266 words), diary steps 1–4, extended recorder |

## Checks

- `npx tsc -b` → clean.
- `npx vitest run` → **7 files, 202 tests passed** (sections.test.ts: 29, existing 173 unchanged).
- `rust/build.sh --test` → **2 passed**, wasm 179145 bytes, recommitted.
- The ops landed with the existing suite still green *before* the new test (`6 files, 173 tests`), so no replayed bench became live by accident and no fmt preset changed.
- One full-suite run failed `eval.test.ts > sees the script's top-level names…` once and never again in six runs; not reproduced, message not captured (that run took 34 s under load). Recorded in the diary as such.

## Left out

`value.logic`/`value.not` (`&&`, `||`, `!`), the other `rows.*`/`bin.*` ops, Mach-O and ELF32 (→ `NotPorted`, bench replays), `sha256` in evidence (nothing prints it), `Engine.key`/memoization/`fingerprint`, `difflib` hints (messages kept), the toy driver in the stated domain, machine files (`/usr/bin/ls` → `file:/usr/bin/ls`, replays), and the local runner (D15).

**Last commit:** `14aeb8c` (code in `c2df794`).
