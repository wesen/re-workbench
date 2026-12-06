---
Title: 'Review and judge follow-ups: what each fix changes and why'
Ticket: REWB-002
Status: active
Topics:
    - review
    - frontend
    - worker
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles:
    - Path: /home/manuel/code/wesen/2026-12-05--re-workbench/web/src/app/actions.ts
      Note: sendActions drops an answer for a workspace that is no longer open (Codex finding 1)
    - Path: /home/manuel/code/wesen/2026-12-05--re-workbench/web/src/app/benchApi.ts
      Note: the only event listener; ignores rerun 'script', script, eval, open and workspaces events (Codex finding 2)
    - Path: /home/manuel/code/wesen/2026-12-05--re-workbench/imports/epson-driver-2026-12-05/tools/ninqlib/ui/app.js
      Note: poll() (1297-1330) and show() (128-145), the behaviour the page follows
    - Path: /home/manuel/code/wesen/2026-12-05--re-workbench/web/src/worker/vfs.ts
      Note: mayRead's --allow-read hint (judge fix 5)
ExternalSources:
    - https://github.com/wesen/re-workbench/pull/1
Summary: "The fixes from Codex's review of PR #1 and from the blind judge of the user-track reports, each with its cause in the code, the change and how it is tested."
LastUpdated: 2026-12-05T23:20:00-05:00
WhatFor: "Deciding and reviewing the REWB-002 changes."
WhenToUse: "Before changing how the page follows the worker's events, or the judge's items."
---

# Review and judge follow-ups: what each fix changes and why

This document covers two sources of defects found after the port's first pull request (PR #1). The first is
Codex's automated review of that PR: two findings, both about how the page keeps its copy of a workspace in step
with the worker. The second is the blind judge who scored the reports of four agents that used the port
(REWB-001, `scripts/08-cosplay-u/judge/verdict.md`): five fixes, of which persistence has its own ticket
(REWB-003). Two page observations made while taking the report's screenshots (REWB-001 tasks j7ld and kvr0) and one
user-track finding about the Script drawer (c1rz) complete the list.

## 1. How the page follows the worker

The page keeps one cache entry per open workspace: the *bench* (title, script, state, tiles), fetched with
`GET ws/<name>` through RTK Query (`web/src/app/benchApi.ts`). Two things change a bench after it is fetched:

- **Answers.** When the page sends actions (`POST ws/<name>/dispatch`), it first applies them locally
  (`page.inflight`, so the change shows at once), then folds the worker's answer into the cache with
  `acceptAnswer(name, out)`.
- **Events.** The worker announces what happens to every page (`app.event(type, data)` → `postMessage({event})`):
  `state` (a workspace's state changed, with `rerun: false | 'tiles' | 'script'`), `tiles` (queued tiles finished),
  `script` (a script was written), `eval` (an `eval()` ran in a workspace), `open` (a workspace should be shown),
  `workspaces` (the list changed). The original page read the same events by polling (`app.js:1297`, `poll()`).

The original's `poll()` decides, per event batch, between four reactions: open another workspace, reload the open
one (`GET ws/<name>` again), take a new state and redraw, or redraw finished tiles. The port's listener
(`benchApi.ts:36-46`) implements only the last two. Codex's findings are two consequences of that gap and of one
early return.

### 1.1 Finding 1: an answer for a workspace that is no longer open is dropped

`sendActions` (`actions.ts:30-37`) awaits the dispatch answer and then returns early if the page has meanwhile
opened another workspace:

```ts
const res = await d(benchApi.endpoints.dispatch.initiate({ name, actions: acts }))
if (get().page.name !== name) return          // ← A's answer is discarded
d(page.actions.answered())
…
d(acceptAnswer(name, res.data))
```

The worker did apply the actions and wrote A's state. The state event that follows is ignored as well, because it
carries this page's `client` id. RTK Query keeps A's cache entry for 60 s after its last subscriber leaves, so
reopening A within that time shows the state from before the action.

The original returns early too (`app.js:187`, `if (name !== S.name) return`), but there it is harmless: the
original keeps no per-workspace cache and fetches A again when A is reopened. The port's cache makes the early
return a defect.

**Change.** Fold the answer into A's cache whatever is open (`acceptAnswer` updates the entry for `name`, a no-op if
it is gone); guard only what belongs to the open workspace: `page.answered()` (the in-flight list belongs to the
open workspace and was emptied when another was opened, `pageSlice.open`), toasts and the status note.

### 1.2 Finding 2: a change that needs the script to run again does not reload the bench

When an `eval()` snippet dispatches actions, or a queued job finds that a script-level read changed, the worker
clears the run and emits `state` with `rerun: 'script'` (`app.ts:181`, `:560`). The original reloads the bench
(`if (e.rerun === 'script') reload = true`); the port only replaces the cached state, so the tiles stay computed
from the old state until the person presses Run. The same holds for `script` events (a script written by the
agent or by `workspace.write`), `eval` events, `open` and `workspaces`, which the port ignores entirely.

**Change.** One page-level event handler, `web/src/app/events.ts`, replaces the listener in `onCacheEntryAdded` and
reproduces `poll()`:

| Event | Condition (as `poll()`) | Reaction |
|---|---|---|
| `state` | open workspace, other client, newer `rev` | take the state, merge tiles; if `rerun === 'script'`: reload |
| `state` | another workspace | take the state into that workspace's cache entry if it has one |
| `tiles` | any workspace with a cache entry | merge |
| `script` | open workspace, `by !== 'person'` | reload |
| `eval` | open workspace | reload |
| `open` | — | open that workspace |
| `workspaces` | — | refetch the list (`Info` tag) |

The decision is a pure function, `reactTo(events, page) → { reload, open, info, … }`, tested without a worker; the
wiring is tested with the real store against an App in the same process (`vi.mock('../app/client')`, routing
requests through `worker/router.ts`).

## 2. The judge's fixes

### 2.1 Fix 2: `explore.checksum` near-misses, and a negative `at`

`explore.checksum(samples, { at, size })` (`ninqlib/js/fmt_tools.js:113-140`) tries every algorithm, byte order
and start offset and keeps the combinations that hold for *every* sample (`list.every`). One damaged sample turns
the answer into `[]`; an agent read 144 records, got `[]`, and had to drop records by hand to find `sum8` over
143. The doc comment does not say that a negative `at` names the checksum's *last* byte (`at: -1, size: 2` is
right, `at: -2, size: 2` is not).

**Change (upstream library, staged in `imports/`).** When no combination holds for every sample, return the
combinations that hold for all but a few (at most `max(1, ⌊n/20⌋)` samples), each with `samples` (how many hold),
`of` (how many were given) and `misses` (the indices that do not, at most 8). A full match is reported exactly as
before, so the recorded answers do not change. The comment states the meaning of a negative `at`. `imports/` is
read-only except in a commit that says why (AGENTS.md); the change is also written as a patch for the original
(`scripts/upstream/`).

### 2.2 Fix 3: the tabs of a tile group that do not fit are invisible

The original's stylesheet hides the tab strip's scrollbar (`app.css:50`, `scrollbar-width: none`) and lets a tab
be 340 px wide (`:51`). At 1280×720, `dsp`'s strip of three tabs is 828 px wide in a 315 px column; two tabs
cannot be seen or reached without a trackpad.

**Change (port stylesheet, after the original's).** A thin visible scrollbar, a narrower maximum width (220 px with
an ellipsis; the full title stays in the tab's `title`), and a fade on the strip's right edge when it overflows.

### 2.3 Fix 4: the decode handle and the byte-order step in the agent's guide

`agent.md` documents only `run/issues/as` of the handle `fmt.decode` returns; the methods `leaves()` (with each
leaf's `check`), `tree()`, `stats()`, `ok()` and `is()` appear only in an error message. Nothing tells the reader to
settle the file's byte order before reading values; one agent read little-endian records as big-endian and got
the layout and the scales wrong.

**Change (upstream document, staged in `imports/`).** A short section in `agent.md`; the in-browser agent
(REWB-006) uses the same guide.

### 2.4 Fix 5: a refused read names a flag the browser cannot take

`vfs.ts:122` answers `Reading ui/fixtures/formats/logo.png is not allowed. Use --allow-read …`: in the browser
there is no command line. The read was refused because a relative path resolves against `/`, outside the readable
root (`/ninq-state`).

**Change.** Relative paths resolve against the state folder, where the bundle's files are (`ui/fixtures/…` then
names the fixture the brief meant). A refusal names what the browser can read: the bundle's folders. The hint keeps
the original's wording only where the original's rule applies (absolute paths outside the roots).

## 3. Page observations

- **c1rz, the Script drawer after an action.** The drawer shows `bench.script`, the script of the last run. An action
  that does not re-run the script rewrites the script's `.state({…})` in the worker but the page never sees the new
  text. The original behaves the same (`#script-text` is only set in `show()`), but the port's drawer says "an
  unedited draft follows the bench". **Change:** a `GET ws/<name>/script` route (the original has none; it is an
  addition and says so), fetched by the drawer when it is open, not edited, and the state's `rev` changed.
- **j7ld, controls and another client's parameter change.** Checked by reading both pages: the controls widget
  draws from the tile's value, which the worker computes from the state of the run; whether it follows a `state`
  event from another client depends on whether the page redraws the controls tile from the new state. To be
  established against the original's code before changing anything; recorded in the diary.
- **kvr0, the tree widget's overlapping row** in `unknown`. The widget is the original's (`legacy/`); to be checked
  in the original's stylesheet first.

## 4. Order of work and validation

1. Findings 1 and 2 with their tests (`web/src/test/page-events.test.ts`), then a browser check.
2. Fix 5 (`vfs.ts`), fix 3 (stylesheet), c1rz.
3. j7ld and kvr0: establish whether the original differs; fix only port defects.
4. Fixes 2 and 4: one commit to `imports/` that says why, the patch in `scripts/upstream/`.

Each group is one commit, validated with `pnpm test` and `pnpm typecheck`; page changes also in a browser, with a
playwright-core script of this ticket (not the shared browser).

## 5. As built (2026-12-05)

All items are done; the diary (Steps 2-6) has the evidence. Where the change differs from the plan above:

- **Fix 3 (tabs):** a scrollbar alone did not tell anyone tabs were missing, so the strip counts the tabs out of
  view ("⋯ N", a list to pick from) and scrolls the active tab into view, besides the thin scrollbar and 220 px tabs.
  No fade.
- **Fix 5 (paths):** every refusal gets the browser's hint (there is no flag in the browser).
- **c1rz:** the drawer's query is keyed by the run's `gen` as well as the state's `rev` (Run and Save change `gen`).
- **j7ld:** the original has the same defect (its draw key has no params); the port's key for a controls tile now
  includes them, and `draw()` keeps the focus of the input being used.
- **kvr0:** the original has the same defect (`* { min-width: 0 }`); fixed in the port's stylesheet.
- **Fixes 2 and 4:** as planned; `explore.align` asks for full matches only (`near: false`).
