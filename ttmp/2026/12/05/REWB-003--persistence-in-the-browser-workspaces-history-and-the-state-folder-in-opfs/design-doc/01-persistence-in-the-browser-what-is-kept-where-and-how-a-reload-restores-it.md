---
Title: 'Persistence in the browser: what is kept, where, and how a reload restores it'
Ticket: REWB-003
Status: active
Topics:
    - persistence
    - worker
    - frontend
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "What the bench keeps across a reload (workspaces, their history, the project's shared slices), how it is stored in the browser's origin-private file system from the worker, what a second tab does, and how a script is exported and imported."
LastUpdated: 2026-12-05T23:37:41.122476471-05:00
WhatFor: "Implementing and reviewing REWB-003 (judge fix 1, REWB-001 task d8s4)."
WhenToUse: "Before changing what the worker keeps, or how it starts."
---

# Persistence in the browser: what is kept, where, and how a reload restores it

The port keeps everything in the worker's memory. A reload starts a new worker, which seeds the 40 presets again,
and anything the person made is gone. The blind judge of the REWB-001 user track found this in three of the four
reports and put it first among the fixes: "Keep workspaces across a reload, or at least warn and let a script be
exported and imported" (`scripts/08-cosplay-u/judge/verdict.md:132`). This document decides what the bench keeps,
where it keeps it, how a reload restores it, and what happens when two tabs are open.

## 1. What the original keeps

The original is a server with a state folder on disk. Everything that outlives a request is a file under
`<state>/workspaces/`:

| File | Written when | Read when |
|---|---|---|
| `<name>.js` | the script is saved, or an action changes the state (the state is written into the script's `.state({…})`, `bench.py: write_state`) | the workspace is listed, opened or run |
| `lib/<file>.js` | seeding (`--seed all`) | a script `require`s it |
| `.history/<name>.jsonl` | every history line, appended (`server.py:30-56`, `History._add`) | the workspace's history is first needed; undo and redo stacks are rebuilt from the lines |
| `.project.json` | a slice with `scope: 'project'` changes (`server.py:404-412`) | the server starts |
| `.proposals/<name>.json`, `<name>.proposal.js` | the agent opens a proposal | the proposal is shown |

Three things are kept in memory only, on purpose: slices declared `persist: false` (`self.memory`), the revision
counter of each workspace's state (`self.revs`), and the event log. The port does the same.

The port's worker already has the in-memory halves of these: `Workspaces.files` (scripts), `Workspaces.libs`,
`App.histories` (`History` objects with the same lines as the original's), and `App.project`. Proposals are not
ported (`NOT_YET.proposal`), and a script cannot write files (`host.ts:202`, `do_write` throws `NotPorted`), so
neither needs storage yet.

## 2. Where: the origin-private file system, from the worker

The browser offers three places a page can keep data: `localStorage` (strings, synchronous, about 5 MB, not in
workers), IndexedDB (structured values, asynchronous) and the origin-private file system, OPFS
(`navigator.storage.getDirectory()`: a folder tree private to the origin). OPFS is chosen because its shape is the
original's: a folder of files. A history log stays a `.jsonl` file that is appended to, a workspace stays a `.js`
file, and a person who knows the original's state folder recognises the layout.

Inside a dedicated worker, a file can be opened with `createSyncAccessHandle()`, which gives synchronous `read`,
`write`, `truncate`, `getSize` and `flush`. Opening the handle is asynchronous; once open, writes are synchronous and
fast. The bench worker is a dedicated worker, so it can use them; the page does not touch storage at all.

The layout mirrors the original under one folder, `rewb/`:

```text
OPFS root
└── rewb/
    └── workspaces/
        ├── <name>.js
        ├── .project.json
        └── .history/
            └── <name>.jsonl
```

`lib/` is not stored: the libraries come with the app (`sources.ts`) and nothing writes them.

## 3. How: a `Disk` behind the App

The App does not call OPFS directly. It gets a `Disk` (`web/src/worker/disk.ts`), an interface small enough that a
version in memory can stand in for it in tests:

```ts
interface Disk {
  readonly kind: 'opfs' | 'memory'
  load(): Promise<Map<string, { text: string; mtime: number }>>   // every file, path relative to the folder
  write(path: string, text: string): void                          // replace the file
  append(path: string, text: string): void                         // add to the end
  clear(): Promise<void>                                           // start over
  settled(): Promise<void>                                         // every write so far is on disk
}
```

`write` and `append` return at once. The App's code that changes a workspace is synchronous (an action is applied,
the state is written into the script, the history line is recorded, all in one call), and it should stay so. The
OPFS disk therefore queues the operations and performs them in order on a promise chain. Two writes to the same file
that are both still waiting collapse into the last one; appends to the same file are joined. Each operation opens
the file's sync access handle, writes, flushes and closes it.

Writing behind has one cost: if the worker is terminated in the few milliseconds between an action and its write,
that write is lost. A reload terminates the worker, so a reload within those milliseconds of an action loses the
action. The original writes synchronously and has no such window. The window is the time to open a handle and write
a small file, measured in the browser check (§7); it is not worth making every action wait for it.

### 3.1 Start-up

`App.ready` today loads QuickJS and the Rust module, mounts the bundle and seeds. With a disk it becomes:

```text
loadQuickJS, loadRewb, mount the bundle
files = await disk.load()
for each workspaces/<name>.js in files:  workspaces.files.set(name, { source, modified: mtime })
project = files['workspaces/.project.json'] (parsed), or {}
the history lines of each workspace are kept aside, parsed on first use (App.log(name))
workspaces.persist = (name, source) => disk.write(`workspaces/${name}.js`, source)
workspaces.seed()      // the libraries always; the presets only if there is no workspace (as --seed all)
```

Seeding after the hook is installed means a first start writes the 40 presets to the disk, as the original's first
start writes them to the state folder. From then on the disk holds them, and an edited preset stays edited.

One consequence follows: a new version of the app with a changed preset does not replace the person's copy. The
original behaves the same. The replay of a preset that needs engine ops matches the recording by the script's body
without its state (`app.ts`, `fallback`: `body(g.full.script) !== body(source)`), so a preset whose state changed
still replays, and one whose code changed is run live, as before. "Start over" (§5) is the way back to the presets.

### 3.2 History

`History` gets an optional sink, called with each line it adds; the App passes
`line => disk.append(`workspaces/.history/${name}.jsonl`, JSON.stringify(line) + '\n')`. A `History` built from stored
lines replays them through the same `add` (without the sink), so the undo and redo stacks come back as they were, as
the original's constructor does. A line that does not parse is skipped, as the original skips it.

### 3.3 Project slices

`saveState` writes `.project.json` when a project slice changed, as `server.py:404-412` does.

## 4. Two tabs

The original had one server and any number of pages. The port has one worker per tab (decision D8), so two tabs are
two Apps with their own memory. If both wrote to the same folder, each would overwrite the other's scripts with its
own version, and both would append to the same history files, which would then hold two interleaved histories.

The worker takes a Web Lock (`navigator.locks.request('rewb-state', { ifAvailable: true }, …)`, held for the
worker's life) before it writes. The first tab gets it and keeps its workspaces. A tab that does not get it loads
what is stored, so it starts where the other left off, but keeps its changes in memory and says so: the info's
`storage` is `{ kind: 'memory', why: 'Another tab has the workspaces open; changes in this tab are not kept.' }`.
When the browser has no OPFS (some private modes) or no locks, the `why` says that instead. Closing the first tab
releases the lock; the next tab opened or reloaded takes it.

## 5. What the page shows

- **Where the workspaces are kept.** `GET info` gains `storage: { kind, why? }`. When `kind` is `memory`, the top
  bar shows a short warning ("Not kept: …" with the reason) so nobody is surprised by a reload.
- **Export and import** (judge F8). The Script drawer gets "Download" (the script as `<name>.js`, the text
  `GET ws/<name>/script` returns) and "Open file…" (a `.js` file becomes a new workspace named after the file,
  numbered if the name is taken, through the existing `POST workspaces` with `source`). These work with or without
  storage, so a person in a memory-only tab can still take their work with them.
- **Start over.** The New dialog gets "Start over…", which asks for confirmation, then `POST storage/reset`: the
  worker clears the folder and the page reloads, which seeds the presets again.

## 6. What is not kept

- Slices with `persist: false`, the revision counters and the event log (as the original).
- The page's own choices (open drawers, palette): `localStorage`, as today for the agent drawer.
- Recordings and the bundle: they come with the app.

## 7. Tests and checks

- `MemoryDisk` in `web/src/test/persistence.test.ts`: an App with a disk creates a workspace, applies actions,
  sets a project slice; a second App on the same disk lists the workspace with its state in the script, has the
  same history (undo works after the "reload"), and the project slice; seeding does not overwrite an edited preset;
  a stored history line that does not parse is skipped.
- Browser (`scripts/01-browser-check-reload.mjs`, against `pnpm dev`): the judge's scenario (New → name → Save →
  reload → the workspace is there, with its history); a second tab says its changes are not kept; Download gives the
  script; Open file creates a workspace; the delay between an action and its write.

## 8. Order of work

1. `disk.ts` (`MemoryDisk`, `OpfsDisk`), the App's start-up, `History`'s sink, `.project.json`; tests.
2. The worker entry: OPFS and the lock; `info.storage`; `POST storage/reset`.
3. The page: the warning, Download, Open file, Start over; browser check.
