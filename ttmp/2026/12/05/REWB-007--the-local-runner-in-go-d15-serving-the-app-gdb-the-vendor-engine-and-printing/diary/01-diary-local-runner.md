---
Title: 'Diary: local runner'
Ticket: REWB-007
Status: active
Topics:
    - go
    - backend
    - architecture
DocType: diary
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "The main agent's diary of REWB-007: the local runner (D15) designed, then built in Go for gdb, with the worker's synchronous client and the page's pairing."
LastUpdated: 2026-12-06T00:21:01.453281862-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: local runner

This diary belongs to the main agent while it works on REWB-007. The request (item 5 of "do 1-5") is quoted in
REWB-002's diary, Step 1, with its follow-up about tickets, design docs and diaries.

## Step 1: What runs where, and the design

D15 had decided that an optional local runner does the process work a browser cannot, and left its protocol to a
task (REWB-001 8a3o). Reading `debug.py` settled the main line: the gdb conversation is process work, and everything
that interprets the binary (breakpoint addresses from plans, the slide, static pcs, function names, a hole's
register) is engine work that stays in the worker. The oracle and printing are Epson-specific Python that the
runner should call, not rewrite, and they only run where the Epson software is installed (macOS paths). The design
doc records this, why Go, how a synchronous door reaches a separate program, and how the runner keeps other websites
out.

### Prompt Context
**User prompt (verbatim):** see REWB-002's diary, Step 1 ("alright, do 1-5. …") and its follow-up.
**Assistant interpretation:** Item 5: the D15 design (task 8a3o) using the earlier Go probes, then a Go module that
serves the app and runs gdb, the vendor engine and printing.
**Inferred user intent:** The port gets back what the original does with real programs, without giving up the
static site.
**Commit (code):** e9e9eeb — "REWB-007: design doc for the local runner (D15; REWB-001 task 8a3o): …"

### What I did
- Read D12, D14 and D15 in the intern guide (`design-doc/01-…md:915-1010`), the probe README
  (`REWB-001/scripts/09-goja-probe/README.md`), `ninqlib/debug.py` (whole), `ninqlib/host.py:360-375`
  (`do_debug_start`, `do_debug`), `ninqlib/js/ninq.js:408-425` (`debug()`), `binqlib/epson.py`,
  `binqlib/printer.py:42-66`, `binqlib/engine.py:1018-1055` (oracle ops), the port's `host.ts`, `engine.ts`, `elf.ts`.
- Looked at `golden/ws/debugger.json` (the `stops` tile: cmd `0x1`, `0x21` with payload `03e8`, `0x30`, `0x40`,
  `0x31`, exited 0) and the preset `e-debugger.js`.
- Checked the machine: `go1.25.5`, `/usr/bin/gdb`, `/usr/bin/ipptool`, no lldb.
- Design doc `design-doc/01-the-local-runner-…md` §1–§8; five tasks.

### Why
- The runner does no engine work, so there is one engine (the worker's), not a Go copy to keep equal.
- Synchronous XHR: the QuickJS door cannot wait for a promise, and dedicated workers may make synchronous requests.
- Host check against DNS rebinding, Origin check and CORS only for allowed origins, a token on every request.

### What worked
- N/A (reading and design).

### What didn't work
- N/A.

### What I learned
- The oracle can only run where `/Library/Printers/EPSON/…` and `/Applications/Epson Software/…` exist
  (`epson.py: FILES`); on this Linux machine it cannot be tested.

### What was tricky to build
- N/A.

### What warrants a second pair of eyes
- Running uploaded binaries: the token, Host and Origin checks and `--allow debug` are what stand in front of it.

### What should be done in the future
- Steps 4 and 5 of the plan (oracle and printing on a Mac; install, sign, lldb).

### Code review instructions
- The design doc.

### Technical details
- N/A.

## Step 2: The Go module: checks, files, the gdb session

`runner/` is a standard-library Go module. Its gdb session reproduces the original's recorded `e-debugger` stops on
the first run; the HTTP side checks the token, Host, Origin and abilities.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Plan steps 1 and 2.
**Inferred user intent:** As Step 1.
**Commit (code):** 992dcb8 — "REWB-007: the local runner in Go: checks (token, Host, Origin), abilities and --read, files by SHA-256, gdb MI sessions, serving the app"

### What I did
- `internal/files`: files named by SHA-256 (0700), written beside their name and renamed.
- `internal/gdb/mi.go`: `ParseStop` (the original's reason names; the exit code is octal), `ErrorOf`, `Console`
  (`strconv.Unquote` for gdb's C strings), `RegisterValue` (64-bit hex), `MemoryContents`, `Frames`, `Base`.
- `internal/gdb/session.go`: `Start` (`gdb --interpreter=mi2 -q -nx`, its own process group,
  `disable-randomization`, `starti ARGS < stdin > Dir/stdout`, `info proc mappings`), `Break`, `Continue(limit)`
  (SIGINT to gdb at the deadline), `Register`, `Read`, `Frames`, `Close` (`-gdb-exit`, kill after 5 s).
- `internal/server/server.go`: the checks, `hello`, files, `debug/start`, `debug/<id>`, the app with optional
  COOP/COEP; `Reap` for idle sessions. `cmd/rewb-runner/main.go`: flags, the printed URL and token.
- Tests: `mi_test.go`, `session_test.go` (demo:proto vs the recording; a deadline on `sleep 30`; an error),
  `server_test.go` (the checks, files, `--read`, serving, debug over HTTP).

### Why
- The program's stdin is `/dev/null` when none is given: otherwise it inherits gdb's stdin, which is the runner's
  MI pipe. Its stdout goes to a file so its lines cannot mix with MI records.

### What worked
- `go test ./internal/gdb/`: `TestProtoUnderGdbMatchesTheRecording` passed on its first run (0.29 s), and
  `TestContinueStopsAtItsDeadline` (0.74 s).
- Smoke run of the binary on port 7715: `hello` answered
  `{"abilities":["debug"],"platform":"linux/amd64","tools":{"gdb":"/usr/bin/gdb",…}}`; a request with
  `Host: evil.example:7715` got `This runner answers only at 127.0.0.1:7715, localhost:7715, [::1]:7715`. Stopped by
  its PID.
- `GOOS=darwin GOARCH=arm64 go build ./...`: ok.

### What didn't work
- `go test ./...` panicked: `pattern "GET /" … conflicts with pattern "/runner/"`. Go's `ServeMux` refuses two
  patterns where each is more specific in a different way (method vs path). The app is now at `/`, and its handler
  refuses methods other than GET and HEAD.
- `GOOS=windows go build ./...`: `unknown field Setpgid in struct literal of type syscall.SysProcAttr`,
  `undefined: syscall.Kill`. Windows is not a target (gdb on Linux, lldb on macOS); not changed.
- I first wrote `debugStart` as a placeholder that answered nothing, and wired it to `startSession` before running
  anything.

### What I learned
- gdb answers `-data-evaluate-expression $nosuchreg` with `^done,value="void"`, not an error; the session reports
  "gdb gave no number".

### What was tricky to build
- The deadline on `continue`. gdb in MI's synchronous mode reads no command while the program runs, so
  `-exec-interrupt` cannot be sent; `SIGINT` to the gdb process makes gdb stop the program, and the `*stopped`
  record and the prompt follow. The test checks that gdb still answers afterwards.

### What warrants a second pair of eyes
- `server.go`: the Origin check lets requests without `Origin` through (curl, the CLI); they still need the token.

### What should be done in the future
- A test of `Reap`.

### Code review instructions
- `cd runner && go vet ./... && go test ./...`.

### Technical details
- The recorded breakpoint is static `0x138c` (frame_done's call to dispatch); demo:proto is a PIE, static base 0.

## Step 3: The worker's client, debug() routed to the runner, pairing in the page

A script's `debug()` in the browser now runs the program under gdb at the runner. From the browser's worker, the
debug script on demo:proto gives the six recorded stops in 630 ms; the vitest test does the same through curl.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Plan step 3.
**Inferred user intent:** As Step 1.
**Commit (code):** 332282d — "REWB-007: debug() in the browser runs under gdb at the local runner (sync XHR from the worker; pairing in the page)"

### What I did
- `runner`: `POST /runner/files` (the runner hashes; `files.Store.Add`), with a test.
- `web/src/worker/local.ts`: `xhrTransport` (synchronous XHR with a timeout), `LocalRunner` (`call`, `connect`,
  `allows`, `file` with `HEAD` before sending again), `elfStaticBase`, `ARGS`, `safe`, `Debugger` (`step`: break,
  continue, regs, arg, read, frames; value refused).
- `host.ts`: `do_debug_start` (NotPorted without a runner; the target plan to an `ElfBinary`; stdin through the VFS;
  `epson:` arguments and `stdout` refused), `do_debug`, `evaluate`.
- `app.ts`: `local`, `configureRunner`, `runnerInfo`, `info().runner`, option `transport`; `router.ts`:
  `GET runner`, `POST runner/config`.
- Page: `app/runnerPairing.ts` (`#runner=` taken before the page reads its hash), `restoreRunner()` in `main.tsx`,
  `runnerConfig` mutation, `pageReaction` for `runner` events, `RunnerMenu`, the header button.
- `extra.css`: the `.akey` inputs (the agent's key field was a white box in the dark theme, seen in this step's
  screenshot; a REWB-006 defect).
- `web/src/test/runner.test.ts` (5), `live-helpers.ts` (`transport`), `scripts/01-browser-check-runner.mjs`.

### Why
- `POST /runner/files`: `crypto.subtle.digest` returns a promise, which the synchronous door cannot wait for.
- Without a runner `debug()` still throws `NotPorted`, so the debugger presets stay replayed instead of failing.

### What worked
- `pnpm vitest run src/test/runner.test.ts`: 5 passed (the test builds the runner with `go build`, starts it on a free
  port, and pairs through curl).
- Browser, the app built (`pnpm build`) and served by the runner on 7716:
  ```
  1. hash after load: "#agent" | token kept in sessionStorage: true
  2. paired: true | abilities: [ 'debug' ] | platform: linux/amd64
  3. debug() from the browser worker: 6 stops in 630 ms
     equal to the recording: true
  4. Runner menu: Paired with http://127.0.0.1:7716 · linux/amd64 · allows debug Forget
  5. after reload, paired again: true
  page errors: none
  ```
  The runner was stopped by its PID afterwards.

### What didn't work
- The first `runner.test.ts` run: 3 failed, the debug test with `debug() runs the program, which a browser cannot
  do: it needs the local runner …`. My edit of `live-helpers.ts` had not applied (its import line is
  `import { App, type Golden }`, and the script's assertion stopped it before the file was written), so the App had
  no transport and `configureRunner` used XHR, which node lacks. Fixed the edit; 5 passed.
- The first browser run: `error: The runner has no POST /runner/files`: the runner binary in the scratchpad was
  built before that route. Rebuilt; the run above.
- The full suite (`pnpm typecheck && pnpm test`): `Tests  1 failed | 259 passed (260)`. REWB-005's e-stream test
  expected the old message (`error: 'debug' is not in the browser version yet. …`); it now reads `error: debug() runs
  the program, which a browser cannot do: it needs the local runner (rewb-runner --allow debug), paired with this
  page. A producer cannot be replayed from a recording.` An intended change; the expectation is updated, and
  `producers.test.ts` passes (4).

### What I learned
- The page's default workspace after the fragment is removed was `agent` (the hash became `#agent`).

### What was tricky to build
- Keeping the token out of the page's hash routing: `App.tsx` reads `location.hash` as the workspace name, so
  `#runner=…` is replaced in `main.tsx` before the first render.

### What warrants a second pair of eyes
- `local.ts: Debugger.resume`: the comparison of gdb's `from` with the runner's path decides whether a stop is in
  the program or in a library.
- The Pair button takes the menu's full-width button style.

### What should be done in the future
- The engine half of `value(hole)` and `breakAt()` on matches when REWB-004's index arrives; then `e-debugger` and
  `e-stream` run live with a runner.
- Plan steps 4 and 5.

### Code review instructions
- `web/src/worker/local.ts`, `host.ts` (debug), `app.ts` (`configureRunner`), `app/runnerPairing.ts`.
- `cd web && pnpm vitest run src/test/runner.test.ts`; the browser check with a runner started with `--dist web/dist`.

### Technical details
- `node scripts/01-browser-check-runner.mjs <playwright-core> <printed URL> <repo> .playwright-mcp`.

## Step 4: breakAt() on a function, once REWB-004 was merged

REWB-004's analysis was merged into this branch (a3187ef), and with it `bin.fn` and the engine's `Fn` values. The
debugger already handled addresses. A function was refused only because `Fn` did not exist in the browser, so
`breakAt(proto.fn('dispatch'))` now stops at the function's start, as `debug.py` does. A code match
(`fn(…).calls(code.call(…))`) still stops earlier, at the missing `fn.calls` op.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Pick up what the REWB-004 merge made possible in the runner's engine half.
**Inferred user intent:** As Step 1.
**Commit (code):** 264d6f7 — "REWB-007: breakAt() takes a function (bin.fn from REWB-004), as debug.py does; code matches still wait for fn.calls"

### What I did
- Reviewed the REWB-004 branch before merging:
  - its base is a9a27a0, before 579d499 created the REWB-004 ticket stubs, so `changelog.md` and `tasks.md`
    conflicted (add/add); I took the branch's versions;
  - `engine.ts`: `ASSUMPTIONS` now holds `engine.py`'s texts, which I checked against
    `binqlib/engine.py:180-195` (the port's A2, A4 and A12 had been wrong);
  - `host.ts`: one import line.
- On the merged tree:
  - `pnpm typecheck` was clean and `pnpm test` gave `Tests  285 passed (285)`;
  - `rust/build.sh --test` gave `4 passed` and `3 passed`, and its copy of `rewb_wasm.wasm` is byte-identical to the
    committed one (`git diff --quiet` after the build).
- `local.ts`: `Debugger.step('break')` takes an `Fn` (`ops_code.ts`) at its address (`debug.py:140`). Other objects
  (matches) stay `NotPorted`.
- `runner.test.ts`: a sixth test.
  - `d.breakAt(proto.fn('dispatch'))` stops with `{reason: 'breakpoint', fn: 'dispatch', cmd: 1}`, and the address
    `breakAt` reports equals the stop's pc.
  - A code match fails with `'fn.calls' is not in the browser version yet`.

### Why
- `debug.py` takes a function as readily as an address. Refusing it was only a stand-in for the missing `Fn`.

### What worked
- `pnpm vitest run src/test/runner.test.ts`: 6 passed. `pnpm typecheck`: exit 0.

### What didn't work
- `pnpm vitest run src/test/runner.test.ts -t "takes a function"` failed: `expected 'debug() runs the program,
  which a bro…' to be undefined`. The filter skipped the earlier test that pairs the App with the runner. The file's
  tests are ordered on purpose (unpaired, wrong token, pairing, then debug), so the whole file must run.
- I ran `rust/build.sh --test` while the web suite ran, before reading that the script copies the `.wasm` into
  `web/src/worker/wasm/` at the end. The copy was identical and the suite passed, but the two should not run together.

### What I learned
- The match case fails before `breakAt()` sees it, at the plan's `fn.calls` op. The `NotPorted` inside
  `Debugger.step` is reached only by objects that are neither `Fn` nor numbers.

### What was tricky to build
- N/A.

### What warrants a second pair of eyes
- A stop's `fn` is still gdb's function name, not the index's. The index's table (`ops_code.ts: table`) is now in the
  browser and could name the function as the original does; it is not exported yet.

### What should be done in the future
- Event patterns (`fn.calls`, `bin.calls`) and then `value(hole)`: `e-debugger` and `e-stream` live with a runner.

### Code review instructions
- `web/src/worker/local.ts` (`step`, the `break` case), `web/src/test/runner.test.ts` (the sixth test).

### Technical details
- `debug.py:140`: `address = item.event.addr if isinstance(item, Hit) else item.address if isinstance(item, Fn) else int(item, 0) if isinstance(item, str) else int(item)`.
