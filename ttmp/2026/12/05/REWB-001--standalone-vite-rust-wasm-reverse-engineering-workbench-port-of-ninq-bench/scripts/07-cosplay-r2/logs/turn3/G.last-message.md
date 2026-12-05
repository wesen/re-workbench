Turn 3 done: only the design note's "Report" section and a diary step changed, and they are committed.

## 1. What made the 36 pass, and what my own tests missed

They passed because the words are the original's own branches with the same conditions — `change`, `afterChange`, `setState`, `refresh`, `mutate`, each with the `nested` flag — so a snippet and a request take one path, and `do_ws`'s bookkeeping (`changed`, the host's `uiState`/`params`/`uiSelection`, the key filter) follows `bench.py:310-341`, with answers that are the original's objects key for key.

My 56 recorded cases already covered `name`, `script`, `state`, `layout`, `docs`, `tiles`/`tile` (incl. `No tile`), a dispatch with `why`, `undo`/`redo`/`restore`, `select` + `setParam`, `run()` (also mid-snippet), `edit`/`write` failures, and the `/state` bodies including the raising `edit`, `title`, unknown op. Not covered by mine, and passing anyway: a plain value and `log()`, `redo()` with nothing to redo, `tiles()` on a second bench or right after `addTile`/`removeTile`, `setParam` then `state().params`, `write` then `run()` in one snippet, `mutate({op:'addTile'})`.

## 2. Still wrong / missing / fragile (with lines)

- `host.ts:93` `adopt` is a hand-written field list; `js`/`runner` aren't taken, so `ui.tile`/`s.tiles` after `workspace.run()` see the bench's old run; a new `BenchHost` field would be forgotten.
- `app.ts:589` `runHere` doesn't leave the run as the bench's `last` — a second `tiles()` re-runs the script (differs for clock/random-reading scripts).
- `app.ts:365` nested effects run live with no recording fallback; `app.ts:244` the fallback needs a cached recording (true inside `App.eval` only).
- Tile `hash`es differ where a value names the state folder (`runner.ts:379`); `app.ts:531` `runProducer` is a stub; `wire.ts:64` `preview` cuts UTF-16 units vs code points; `app.ts:657` a `/state` body without `source` writes `''`; nothing is persisted (`workspaces.ts:57`).

## 3. Which review item changed the implementation

The first. Without it `do_ws('run')` would have run on the bench's own runner, whose host disposes the QuickJS context the snippet is executing in (`host.ts: context()`) — a crash on the first `workspace.run()`, not a wrong answer. (Items 2/3 and the cut changed shape and test strictness: async `mutate`, `seq` compared, one core per job.)

## 4. What cost the most time

Making recordings comparable: a fresh environment per case (demos/toy content hashes, the `read` allowlist, `<state>` in paths), then separating wall clock (`ms`, history `time`) and path-dependent fields (tile `hash`) from the answers — 28 of my first test failures were exactly that.

**Commit:** `c62a903` — `REWB-001 cosplay-G: report on the hidden suite (36/36), and what is still fragile`
