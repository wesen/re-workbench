## Turn 2: revise, then implement

A reviewer read your design note in a clean checkout of your base commit and wrote the review below. Reviewers can be wrong: before you act on a "must change" item, check it against the original (or record what the original does), then follow it or say why not.

---

# Review of your design

## Must change

1. **`0x1` is not outside.** "a failure the Python message (\"Address 0x1 is outside dwxread\")" and the case "bytes at
   `0x1`": in the original `b.bytes('0x1', 16)` succeeds; the first LOAD segment starts at 0 and holds the ELF header
   (probe: `{"address": "0x1", "size": 16, "hex": "454c4602…"}`). The refusal comes when the range leaves its segment
   (`macho.py:120-126`): `b.bytes('0x2000', 0x1000)` → `Address 0x2000 is outside dwxread`; libtlv's preset-shaped hex
   tile fails the same way. Use one of those.
2. **The marker must not stay in tile values.** "`toJSON` unwraps it so the door, QuickJS and the page still see a
   number": `App.run` returns tiles as objects, not JSON. Probe: vitest's `toEqual(PyFloat(3), 3)` fails, and `wire()`
   turns a `Number` object outside a tile into `{}` (`wire.ts:53-55`). Hash with the markers in `Runner.evaluate`, then
   put plain numbers in the value (keep -0). `value.eq` must compare `valueOf()`: `PyFloat(0) === 0` is false.
3. **Compare the recorded hash.** "with the `<state>` placeholder swapped as `live.test.ts` does": `live.test.ts:66-67`
   re-hashes any tile that names `<state>` (all sections tiles do, in `paths`) with JS numbers, hiding a wrong format.

## Cut

- "`sha256Hex`" and "`Evidence.files` carries it": nothing shows it; tile evidence keeps only file names
  (`bench.py:733-737`, `runner.ts:371-374`).

## Framework changes

- "`object` 0.36.7": it builds offline only with `default-features = false, features = ["read_core", "elf"]`; with
  default features cargo stops at `no matching package named 'ruzstd' found` (probe). Pin it.
- "a `RefCell<Vec<Option<Elf>>>` behind integer handles": say when a handle is freed.
- "the `c-sections` preset opened on `demo:dwx`" works under a new name; the seeded `sections` bench stays replayed
  after Controls switch to `demo:dwx`, because `App.choose()` (`app.ts:217-226`) keeps a ReplayRunner while the body
  is unchanged. Decide whether a rerun tries live first.

## Keep

- The float marker; your probe holds (`747af4aa4c2bf885` vs `5f555e1a705ba116`, confirmed).
- `json()` with "`A ElfFile has no printed form`" (confirmed in the original).
- Entropy "matching `ops_ui.py` line for line": `Counter` order, half-even rounding, the negated sum (keeps -0.0).
- "version 0.2.0", and "`app.replays` stays empty".

---

Now:
1. **Revise.** Add a section "Revision after review" to your design note (at most 300 words): what you accept, what you reject and why, and what changes in the plan.
2. **Implement** the revised design. Keep diary steps as you go, as AGENTS.md says: one per milestone, written when you reach it (in turn 1 every cell's diary was written only at the end). Record failures with the exact command and error text.
3. **Test** against answers recorded from the original: commit the recorder and its recordings with the tests that read them.
4. **Validate** before your last commit: `npx tsc -b` clean, the whole suite (`npx vitest run`) passing, and `rust/build.sh --test`.
5. **Commit** on your branch at coherent boundaries (`REWB-001 cosplay-<ID>: …`). Do not push; never `git stash`.

Final message: what you built, the files, your checks with their results, what you left out, and your last commit hash.
