Report turn done — only the two documents changed (`920c5f6`).

## The four answers in short

1. **What made them pass, and what my tests did/did not cover.** One path per job: `sections()` builds the rows once (Rust tables → `read` per section → entropy/`kind_of`) and every filter is `rows.where` over them, so unrecorded cases still run exercised code. My `golden/sections.json` covered `sections-dwx`, `sections-libtlv` (exactly — `sec-preset-libtlv` is `c-sections.js` with only its default file changed), `text-bytes`, `first-empty`, `bad-column`, `no-file`. It did **not** cover `all-proto`, `code-stripped`, `dense-shapes`, `bss-and-big` (an unfiltered `.sections()` table, a `kind` comparison, a float `>`), and `control-files` is the repository's own `i-files` bench, guarded by the pre-existing 150-odd tests against my `App.choose` change.

2. **Still wrong/missing/fragile (in the note with `path:line`).** `binary.ts:52` Mach-O → `NotPorted` (toy benches still replay) and `elf.rs:59` no 32-bit/big-endian; `ops_ui.ts:55` numeric addresses take Python's `function_names and at`/`Fn` branch as an address (precision above 2^53); `difflib.ts:59` tie-breaking differs from `heapq.nlargest`; `app.ts:219` a forced live retry has no fallback for a non-`NotPorted` failure; `runner.ts:389` only `value`/`context` unwrapped, `ops_ui.ts:15` `Math.log2` vs `math.log2`; `engine.ts:138` `pyType` invents `ElfBinary`.

3. **The review item that mattered.** Item 1, floats in the tile hash (with item 2, compare the recorded hash). Without it `pyjson` writes libtlv's `-0.0` as `0` and integral entropies as digits, so `sections-libtlv`, `sections-dwx`, `all-proto`, `bss-and-big`, `dense-shapes` would have differed in `hash` alone — invisible in the values, and hidden by the re-hash I had planned to copy from `live.test.ts`.

4. **Biggest cost.** The float distinction itself (finding it, then stopping my own test from hiding it — `JSON.parse` turns `-0` into `0`); second, recording around a read-only shared state whose recorder `chdir`s into `imports/` (read-only folders, workspace names without `@`, absolute output paths).

Commit: `920c5f6` (previous code commits: `29681d8`, `5a9bf4e`).
