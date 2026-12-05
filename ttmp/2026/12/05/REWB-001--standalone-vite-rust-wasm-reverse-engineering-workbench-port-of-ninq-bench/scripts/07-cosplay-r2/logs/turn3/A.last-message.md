Committed; the tree is clean and no code changed this turn.

## The four answers, short

**1. What made them pass, and what my tests did and did not cover.** My test compares each tile's `hash` with the *recorded* hash (never a re-hash), which is what pinned the two things the suite is sensitive to: every entropy is a Python float (`3.0`, `0.0`, `-0.0`) and every address is the original's hex text. Covered by my recordings: `sections-dwx`, `sections-libtlv` (preset at 64/4096 bytes plus the Controls dispatch), `first-empty`, `bad-column`, `text-bytes`, and the plan forms behind `all-proto`/`bss-and-big`. **Not** covered: `dense-shapes` (an entropy compared with a number — what `plain()` in `ops.ts:25` exists for), a filter on `kind`, and `no-file` (the resolver's message, `vfs.ts:93`).

**2. Still wrong, missing or fragile.** `app.ts:219` (a replayed bench re-runs its script on every dispatch), `ops_ui.ts:58` (`bin.bytes` with a non-number address reaches `BigInt(NaN)` → the door reports `This is nested too deeply`), `ops.ts:57` (`name in row` lets prototype members through `value.prop`), `ops.ts:124` (`===` is not Python's `==`), `ops_ui.ts:16,18` (`Math.log2`/`toFixed(3)` vs glibc `log2`/`round` within ~1e-13 of a boundary), `engine.ts:164` (null-prototype objects called unprintable), `elf.rs:90` (non-UTF-8 section names lossily decoded).

**3. The review item that mattered.** Item 1 — `PyFloat` out of tile values, hashed and then dropped. Without it `host.big()` (`host.ts:361`) packed every entropy as `{}` on the way back through the door (and `wire()` would have done the same to the page), so `code-stripped`, `dense-shapes` and `all-proto` would have shown `{}` where the original has a number. My own `picked`/`first` tiles had shown exactly that before the fix. Item 2 (`Engine.json`) and item 3 (the clamp) were recorded in `golden/sections.json` but not exercised by the suite.

**4. What cost the most time.** The recorder's surroundings, not the port: the shared state copy arrived read-only, its toy-driver folder is keyed by the compiler's path (`toy.py`), the original `os.chdir`s so `argv` paths have to be resolved first, and `app.create` silently keeps an existing workspace — four separate failures before a single answer was recorded.

**Commit:** `cd6ce2e` (suite ran against `14aeb8c`; implementation in `c2df794`).
