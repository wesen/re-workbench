---
Title: 'Diary: persistence'
Ticket: REWB-003
Status: active
Topics:
    - persistence
    - worker
    - frontend
DocType: diary
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "The main agent's diary of REWB-003: workspaces, history and project slices kept in OPFS; export, import, start over."
LastUpdated: 2026-12-05T23:43:32.329281929-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: persistence

This diary belongs to the main agent while it works on REWB-003. The request that started REWB-002 to REWB-007 is
quoted in REWB-002's diary, Step 1 (`ttmp/2026/12/05/REWB-002--…/diary/01-diary-review-and-judge-follow-ups.md`).

## Step 1: What the original keeps, and the design

Before writing code I read what the original writes to its state folder and what the port keeps in memory. The
original keeps four things on disk: each workspace's script (the state is written into it), the libraries, an
append-only history log per workspace, and the project's shared slices. The port already had the in-memory half of
each, and a `persist` hook on `Workspaces.write` that nobody set.

The design keeps the original's layout under one OPFS folder, behind a small `Disk` interface so the tests can use
a version in memory. The one question the original never had is two tabs: it had one server, the port has one worker
per tab. A Web Lock decides which tab writes.

### Prompt Context
**User prompt (verbatim):** see REWB-002's diary, Step 1 ("alright, do 1-5. …").
**Assistant interpretation:** Item 2 of the list: persistence (OPFS), so workspaces survive a reload; this also covers
the judge's fix 1 and REWB-001 task d8s4.
**Inferred user intent:** A person's work in the port is not lost on reload, as it was not lost in the original.
**Commit (code):** N/A (design; committed with the code in Step 2).

### What I did
- Read the original: `server.py:30-56` (`History`, a `.jsonl` appended per line, replayed at start), `:132-134` and
  `:404-412` (`.project.json`), `:681-699` (proposals), `bench.py:210-250` (`Workspaces`: `<root>/<name>.js`, written
  through a temporary file).
- Read the port: `workspaces.ts` (`files`, `libs`, the unused `persist` hook), `app.ts` (`histories`, `log(name)`,
  `project`, `memory`, `saveState`), `history.ts`, `bench.worker.ts`, `live-helpers.ts`.
- Checked what else might need storage: proposals are not ported (`NOT_YET.proposal`), and a script cannot write
  files (`host.ts:202`: `do_write` throws `NotPorted`), so neither does. The replay of a preset that needs engine ops
  matches the recording by `body(source)`, the script without its state (`app.ts`, `fallback`), so a stored preset
  whose state changed still replays.
- Wrote the design doc `design-doc/01-persistence-in-the-browser-…md`: what the original keeps; OPFS from the worker
  with sync access handles; the `Disk` interface; start-up order (load, install the hook, then seed, so a first
  start writes the presets); `History`'s sink; two tabs and the lock; what the page shows (a banner when not kept,
  Download, Open file, Start over); tests and checks.

### Why
- OPFS rather than IndexedDB: the original's state is a folder of files; keeping that shape keeps the history an
  appendable `.jsonl` and lets a person who knows the original recognise the layout.
- Writes behind a queue: the App's code that changes a workspace is synchronous (apply, write the state into the
  script, record the history line), and stays so.

### What worked
- N/A (no code yet).

### What didn't work
- N/A.

### What I learned
- The judge's fix 1 asked for persistence "or at least warn and let a script be exported and imported"; the
  T-report's F8 (no import or export) stands on its own even with persistence, for a tab that cannot keep anything.

### What was tricky to build
- N/A.

### What warrants a second pair of eyes
- Seeding writes all 40 presets on a first start, as the original does. A later version of the app with a changed
  preset does not replace the person's copy; "Start over" is the way back. That matches the original but may surprise
  someone who updates the port and expects new presets.

### What should be done in the future
- N/A.

### Code review instructions
- The design doc, §3 (start-up) and §4 (two tabs).

### Technical details
- N/A.

## Step 2: Disk, OPFS, the lock, and the page

Workspaces, their history and the project's slices now outlive a reload. The judge's scenario (New → `judge-logo` →
Save → reload) ends with 41 workspaces and `judge-logo` open with its edit. A second tab starts from what is kept and
says that its own changes will not be. The Script drawer downloads the script, the New dialog opens a `.js` file as
a workspace, and "Start over…" brings back the 40 presets.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Implement the design: disk, App start-up, history, project slices, OPFS and the lock,
the page.
**Inferred user intent:** As Step 1.
**Commit (code):** feec1c8 — "REWB-003: workspaces, their history and the project's slices outlive a reload (OPFS); export, import, start over"

### What I did
- `web/src/worker/disk.ts` (new): the `Disk` interface; `MemoryDisk` (two Apps on one instance are two starts);
  `ReadOnlyDisk` (loads, writes nothing, refuses to clear); `OpfsDisk` (folder `rewb/` at the OPFS root; `write` and
  `append` queued on a promise chain, merged per file while waiting; each operation opens a sync access handle,
  writes, flushes, closes; `clear()` waits for the queue, then drops later writes, since the page reloads).
- `history.ts`: `new History(stored?, sink?)`: stored lines are replayed through `add` without the sink (skipping a
  line that does not parse, as `server.py` does); new lines go to the sink.
- `app.ts`: `AppOptions.disk`; `ready` loads the disk after mounting the bundle (`loadDisk`: scripts, history texts
  kept aside until `log(name)` needs them, `.project.json`), installs `workspaces.persist`, then seeds.
  `saveState` writes `.project.json` when a project slice changed. `info().storage` = `{ kind, why? }`.
  `resetStorage()`.
- `router.ts`: `POST storage/reset` (marked as not in `server.py`). `workspaces.ts`: `NAME` exported.
- `bench.worker.ts`: `storage()`: OPFS, or a `MemoryDisk` with the reason; the lock `rewb-state` requested with
  `AbortSignal.timeout(2000)` and held for the worker's life; on timeout, a `ReadOnlyDisk` with the reason.
- Page: `actions.ts` (`createWorkspace(…, source)`, `openScriptFile`, `downloadScript`, `startOver`), `benchApi.ts`
  (`create` takes `source`; `resetStorage`), `PresetsDialog.tsx` (Open file…, a line saying whether workspaces are
  kept, Start over… with an inline confirmation), `ScriptPanel.tsx` (Download), `App.tsx` (a dismissible "Not kept"
  banner), `extra.css`.
- `web/src/test/persistence.test.ts` (6 tests), `live-helpers.ts` (`testApp({ disk })`).
- `scripts/01-browser-check-reload.mjs`, `scripts/02-write-delay.mjs`.

### Why
- The lock is requested with a 2 s wait, not `ifAvailable`: on a reload the new worker can start before the old one
  has been terminated and its lock released; with `ifAvailable` a reload could leave the tab read-only for no reason.
- Start over confirms inline (two buttons) rather than with `window.confirm`, which blocks the page.

### What worked
- `pnpm test`: 242 passed (236 + 6); `pnpm typecheck` clean. With `History`'s sink call removed (in place, then
  restored from a copy), 2 of the 6 fail ("keeps the history…", "…a damaged history line is skipped").
- Browser (`node scripts/01-browser-check-reload.mjs <playwright-core> http://127.0.0.1:5402/ .playwright-mcp`):

  ```text
  first start: options 40 | storage {"kind":"opfs"}
  first start: dsp.js in OPFS 8223 chars
  1. after reload: options 41 | judge-logo listed true | hash #judge-logo | note shown true
  2. after reload: slider 11 | history 1 lines, undo 1 | last [{"type":"params/set","name":"preset","value":11}]
  3. second tab: storage {"kind":"memory","why":"Another tab has the workspaces open, …"} | banner Not kept · …
  4. download: judge-logo.js 140 chars, has the note true
  4. open file: hash #from-disk | listed true
  4. start over: options 40 | judge-logo false | from-disk false | dsp preset back to (no state written)
  page errors: none
  ```

- The write delay, measured apart from the request (`scripts/02-write-delay.mjs`, five dispatches on `dsp`): the
  request took 166–196 ms (the bench rebuilds tiles), and the file had the new value 2–4 ms after the answer. The
  first measurement (213 ms "dispatch → file") included the request.

### What didn't work
- `pnpm typecheck` after wiring the App: `src/worker/app.ts(129,17): error TS2393: Duplicate function
  implementation.` and `Property 'restore' is private`: the App already has `restore(name, n)` (the history route).
  The disk loader is now `loadDisk`.
- Writing this diary: my script looked for a `# Diary: persistence` heading that `docmgr doc add` had not written
  (`ValueError: substring not found`), and the same command went on to commit (5663e92) the write-delay script and
  the changelog without the diary. The diary followed in the next commit.

### What I learned
- Sync access handles are exclusive per file: two tabs writing the same file would fail or interleave, which is a
  second reason for the lock besides the two diverging in-memory states.

### What was tricky to build
- Start-up order. The hook must be installed before seeding, so a first start writes the presets; and loading must
  happen before seeding, so a later start does not seed over what is kept (`seed()` adds presets only when there is no
  workspace).
- Merging queued operations: a `write` replaces whatever waits for that file; an `append` joins a waiting append but
  must not be merged into a waiting `write` (it goes after it).

### What warrants a second pair of eyes
- The window: a reload within a few milliseconds after an answer loses that change. The original writes
  synchronously and has no window.
- A tab that waits 2 s for the lock delays its start by up to 2 s when another tab holds it.
- `OpfsDisk.load()` reads every file at start, history included. A long history of a big state makes start-up
  slower; the text is parsed only when the workspace's history is first used, but it is read at start.

### What should be done in the future
- If histories grow large, read `.history/*.jsonl` lazily from OPFS instead of at start.

### Code review instructions
- `web/src/worker/disk.ts`, `app.ts` (`loadDisk`, `log`, `saveState`, `info`), `bench.worker.ts` (`storage`).
- `cd web && pnpm vitest run src/test/persistence.test.ts`; the browser script with `pnpm dev` running.

### Technical details
- OPFS layout: `rewb/workspaces/<name>.js`, `rewb/workspaces/.project.json`, `rewb/workspaces/.history/<name>.jsonl`.
- Inspect it from the page's console:
  `await (await (await navigator.storage.getDirectory()).getDirectoryHandle('rewb')).getDirectoryHandle('workspaces')`.
