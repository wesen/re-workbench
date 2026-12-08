---
Title: 'The local runner: what runs where, the protocol, pairing, and the gdb session'
Ticket: REWB-007
Status: active
Topics:
    - go
    - backend
    - architecture
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://runner/internal/gdb/session.go
      Note: The gdb MI session (process half of debug.py)
    - Path: repo://runner/internal/server/server.go
      Note: The runner's checks, files and debug routes
    - Path: repo://web/src/test/runner.test.ts
      Note: The worker with the real runner
    - Path: repo://web/src/worker/local.ts
      Note: The worker's runner client and the engine half of Session
ExternalSources: []
Summary: 'Decision D15 made concrete: a Go program on the person''s machine that serves the app and runs what a browser cannot (gdb, the vendor engine, printing), reached from the bench worker by synchronous requests, paired by a token, gated by Host, Origin and abilities.'
LastUpdated: 2026-12-06T00:07:36.984513129-05:00
WhatFor: Implementing and reviewing REWB-007 (REWB-001 task 8a3o).
WhenToUse: Before changing the runner, its protocol, its security checks, or how the worker routes ops to it.
---

# The local runner: what runs where, the protocol, pairing, and the gdb session

The port is a static site (decision D12): the bench runs in a Web Worker, scripts in QuickJS compiled to
WebAssembly, the binary analysis in a Rust crate compiled to WebAssembly. A browser cannot start a process, so four
things the original does are missing: live debugging under gdb, the oracle ops that ask Epson's own engine, printing,
and installing or signing a patched binary. Decision D15 brings them back through an optional program on the
person's machine, the **local runner**. This document makes D15 concrete. It answers four questions in order: which
work moves to the runner and which stays in the worker; how the worker, whose door into the engine is synchronous,
talks to a separate program; how the runner keeps other websites out; and how the first piece, the gdb session, is
built and tested.

## 1. What runs where

The guiding rule is that the runner does **process work only**: it starts programs, talks to them over pipes, and
hands back what they printed. Everything that interprets a binary stays in the worker, because the worker already
has the ELF loader, the indexes and the pattern matcher, and because a second copy of that code in Go would be a
second thing to keep equal to the original.

`debug.py` shows where the line falls. Its `Session` class mixes two kinds of work:

| Work in `debug.py` | Kind | Where it goes |
|---|---|---|
| `start`: evaluate the target plan to a binary; resolve `epson:` arguments | engine | worker |
| `GdbSession.__init__`: start `gdb --interpreter=mi2`, `disable-randomization`, `starti ARGS < stdin`, `info proc mappings` | process | runner |
| the slide: mapping base − `static_base(binary)` | engine | worker (the runner reports the base) |
| `_step('break')`: evaluate a plan to addresses (matches, functions) | engine | worker |
| `set_break(address)`, `resume()`, `register(name)`, `read(address, size)`, `frames()`, `stop()` | process | runner |
| `resume()`'s answer: reason, pc, signal, exit code | process | runner (raw fields) |
| `resume()`'s answer: static pc, `containing` function name, image | engine | worker |
| `value(hole)`: which argument register carries the hole | engine | worker (asks the runner for the register) |

The same rule for the other three:

- **The vendor engine** (`binqlib/epson.py`: `Color.ask`, `Color.image`, `Engine.ask`) builds requests with the
  original's Epson tools (`epl_colorctl`, script 31) and pipes them into Epson's binaries. That code is specific,
  tested, and in Python. The runner calls it through a small adapter (§5) instead of rewriting it.
- **Printing** (`binqlib/printer.py: act`) is `ipptool` plus the original's `epson_job` and `epson_submit`: the same
  adapter.
- **Install and sign** (`ninqlib/actions.py`) copy a patched binary and run `codesign` on macOS: later (§8).

The Epson software is installed at macOS paths (`/Library/Printers/EPSON/…`, `/Applications/Epson Software/…`;
`epson.py: FILES`). The oracle and printing therefore run where that software is, which is a Mac; gdb runs on Linux
and lldb on macOS. The runner must build for both from one source.

## 2. Why Go

Three earlier measurements (REWB-001, `scripts/09-goja-probe/README.md`) asked whether the whole backend could be
Go. Their results:

- goja runs the original's script libraries unchanged: of the 40 recorded presets, every one that did not need the
  engine finished with the recorded title and tile ids, and the 46 tiles with values equal the recordings;
  `__ninq_rewrite` gives identical text in goja and V8 for all 40.
- wazero runs the browser's `rewb_wasm.wasm` unchanged; its compiled code takes about 1.8 times the native time.
- linking the Rust crate natively through cgo is faster, but needs `runtime.LockOSThread()` because the crate keeps
  state in thread-locals.

The runner does not need any of these today: the bench stays in the browser (D12, D15). They matter for two reasons.
First, they show that a later headless mode (a CLI that opens a preset in CI, with the same scripts and the same
wasm) can live in the same Go program. Second, Go itself suits the runner's actual job: one static binary per
platform, cross-compiled to macOS from Linux without a C toolchain; processes and pipes in the standard library; an
HTTP server in the standard library (`net/http` with the Go 1.22 `ServeMux` patterns), with no framework.

## 3. How the worker reaches the runner: synchronous requests

A script calls `debug(proto, opts, d => { … d.continue() … })`. In the worker, `d.continue()` becomes a call
through QuickJS's door into `BenchHost.do_debug`, and that door is synchronous: QuickJS waits for a value, and cannot
wait for a promise (the reason producers, REWB-005, dispatch nested instead of awaiting). A `fetch` therefore cannot
answer `d.continue()`.

A dedicated worker may make **synchronous `XMLHttpRequest`s**, which a page's main thread should not. The worker's
`RunnerClient` uses them: `open(method, url, false)`, `send(body)`, and the answer is there when `send` returns. Two
properties follow:

- The worker is blocked while gdb runs the program to the next breakpoint, as the original's server thread was.
  Requests from the page wait, as they wait while a script runs.
- A synchronous request in a worker may have a `timeout`, so a program that never stops cannot hold the worker
  forever. The runner enforces its own limit as well (§6), so the two agree.

Every answer has the original door's shape: `{ ok: true, value }` or `{ ok: false, error, hint }`, which the worker
turns into a `BinqError`.

## 4. Pairing, and keeping other websites out

The runner listens on `127.0.0.1` only. That does not make it private: any website the person visits can send
requests to `http://127.0.0.1:PORT`. Three checks stand between such a page and a process:

1. **A token.** The runner makes 32 random bytes at start (base64url) and requires them on every `/runner/` request
   in `Authorization: Bearer <token>`, compared in constant time. The token is printed once, as part of a URL.
2. **The `Host` header.** A request whose `Host` is not `127.0.0.1:PORT`, `localhost:PORT` or `[::1]:PORT` is
   refused. This defeats DNS rebinding, where an attacker's domain is made to resolve to 127.0.0.1 so that the
   browser treats the attacker's page as the runner's own origin.
3. **The `Origin` header.** A browser request carries `Origin`; the runner accepts its own origin and those given
   with `--origin`. CORS preflights are answered only for those origins, so no other page can even send the token.

There are two ways to use the runner, and they pair differently:

| Mode | How the page gets the token | Origin seen by the runner |
|---|---|---|
| **The runner serves the app** (`rewb-runner serve`): the page and the runner share an origin | the printed URL `http://127.0.0.1:PORT/#runner=<token>`; the page moves the token from the fragment (never sent to a server) into sessionStorage and removes it from the address bar | its own |
| **The app is served elsewhere** (the dev server, a static host) | the person pastes the runner's URL and token into the page's Runner settings | an `--origin` the person allowed |

The first mode is the recommended one. It needs no CORS at all, and it avoids browsers' rules for pages that reach
the local network from elsewhere (Chrome asks for a permission; the rules for workers differ between browsers). When
the runner serves the app it can also send the cross-origin isolation headers (`Cross-Origin-Opener-Policy`,
`Cross-Origin-Embedder-Policy`), which give the page `SharedArrayBuffer`; REWB-005 needs that to stop a producer
while it runs.

Beyond who may talk to it, the runner limits what may be done, with the original's configuration:

- `--allow` lists abilities, as `ninq ui --allow`: `debug`, `oracle`, `printer-status`, `print`, `install`,
  `sign`. Nothing is allowed by default; an op whose ability is missing is refused with "start the runner with
  `--allow debug`".
- `--read` lists folders whose files may be named by path; `--write` the folders an op may write into.

## 5. The protocol

All requests are JSON over HTTP under `/runner/`. Files the page holds (a binary from OPFS or the bundle, a stdin
fixture) reach the runner by content: the worker computes the SHA-256, asks whether the runner has it, and uploads it
once.

| Request | Body | Answer |
|---|---|---|
| `GET /runner/hello` | — | `{ version, platform, abilities, tools: { gdb, lldb, ipptool, python } }` |
| `HEAD /runner/files/<sha256>` | — | 200 if held, 404 if not |
| `PUT /runner/files/<sha256>` | the bytes | `{ sha256, size }`; refused if the bytes do not hash to the name |
| `POST /runner/debug/start` | `{ file: { sha256 } \| { path }, args, stdin: { sha256 } \| { path } \| null, env }` | `{ id, base, path }` |
| `POST /runner/debug/<id>` | `{ what: 'break', address }` | `{}` |
| | `{ what: 'continue', seconds? }` | `{ reason, addr, signal, from, func, code }` (raw) |
| | `{ what: 'register', name }` | `"0x…"` |
| | `{ what: 'read', address, size }` | hex string |
| | `{ what: 'frames' }` | `[func, …]` |
| | `{ what: 'stop' }` | `null` |
| `POST /runner/oracle` | `{ op: 'color' \| 'engine' \| 'image', … }` | the adapter's answer |
| `POST /runner/printer` | `{ what: 'status' \| 'jobs' \| 'job' \| 'cancel' \| 'print', uri, … }` | the adapter's answer |

Registers come back as hex strings because a 64-bit value does not fit a JavaScript number; the worker reads them
with `BigInt` and returns numbers where the original's values fit.

The oracle and printer requests run the original's own Python through an adapter that the runner ships: a script
that imports `binqlib.epson` or `binqlib.printer` from a checkout of the original (`--original PATH`), reads one
request on stdin and writes one answer on stdout. It runs with `python -I`, from outside the checkout.

## 6. The gdb session

`internal/gdb` drives `gdb --interpreter=mi2 -q PATH` over its standard input and output, as `GdbSession` does:

```text
start:    read until "(gdb)"
          -gdb-set disable-randomization on
          -interpreter-exec console "set environment K=V"        (each env entry)
          -interpreter-exec console "starti ARGS < STDIN"        wait for *stopped
          -interpreter-exec console "info proc mappings"         base = first mapping of PATH at offset 0x0
break:    -break-insert *0xADDR
continue: -exec-continue                                          wait for *stopped
register: -data-evaluate-expression $NAME
read:     -data-read-memory-bytes 0xADDR SIZE
frames:   -stack-list-frames
stop:     -gdb-exit, then kill after 5 s
```

An MI record ends at a line starting `(gdb)`; an `^error,msg="…"` line becomes an error with gdb's message; a
`*stopped,…` line carries `reason`, `addr`, `signal-name`, `from`, `func` and `exit-code` (octal, as gdb prints
it). Unlike the original, each command has a deadline: `continue` waits at most `seconds` (default 30), then sends
`-exec-interrupt`, and answers with `reason: 'timeout'`. A session ends when the page says `stop`, when its worker's
script ends (the JavaScript `debug()` calls `stop` in `finally`), or after ten idle minutes; all sessions end when the
runner exits. Files run under gdb are copies in the runner's state folder (`~/.cache/rewb-runner/files/<sha256>`,
made executable), never files inside a downloaded archive's folder.

## 7. Tests

- **The MI parser** against lines recorded from gdb.
- **The session against real gdb** on `demo:proto` (`golden/bundle/state/demos/…/proto`) with
  `proto-frames.bin` on stdin: break at `frame_done`'s call to `dispatch` (static `0x138c` plus the slide), and
  compare `rdi` (cmd), `rdx` (n) and the payload read through `rsi` at each stop with the recording
  `golden/ws/debugger.json` (`0x1`; `0x21`, 2, `03e8`; `0x30`; `0x40`; `0x31`; exited 0). The test is skipped where
  gdb is missing.
- **The checks**: a wrong token, a foreign `Host`, a foreign `Origin`, a missing ability, a path outside `--read`,
  bytes that do not match their name.
- **The worker**: `RunnerClient` with a fake transport; `do_debug_start`/`do_debug` routing with a fake runner.
- **The browser**: the page served by the runner opens `e-debugger` live (not replayed) once the engine can work out
  `calls(code.call(…))` matches.

## 8. Plan

1. The Go module `runner/`: flags, `hello`, the three checks, serving `web/dist`, files; tests.
2. `internal/gdb` and the debug requests; tests against real gdb and the recording.
3. The worker: `RunnerClient`, pairing (the fragment, the settings form), routing `debug_start`/`debug`; the
   engine half of `Session._step` (the slide, static pc, function names, `value(hole)`).
4. The Python adapter, `oracle` and `printer` (on a Mac with the Epson software).
5. `install` and `sign`; lldb on macOS.

Steps 1 and 2 stand alone. Step 3's `break` with pattern matches needs the engine's call matching, which REWB-004
ports; `break` at a function's address works without it.

## 9. As built (steps 1–3)

Steps 1 to 3 are built: `runner/` (Go, standard library only), `web/src/worker/local.ts`, the routing in
`host.ts`, and the page's pairing (`app/runnerPairing.ts`, the Runner menu). What differs from §1–§8:

- **`POST /runner/files`**, besides `PUT /runner/files/<sha256>`: the runner hashes the bytes and answers the name.
  The worker cannot hash inside the synchronous door, because the browser's SHA-256 (`crypto.subtle.digest`)
  returns a promise. The worker remembers what it sent by path and checks it with `HEAD` before sending it again.
- **The program's standard input is never the runner's pipe to gdb.** With no `stdin`, the program reads
  `/dev/null`; its standard output goes to a file in the session's folder, so it cannot interleave with MI records.
  The original let both through.
- **`continue` has a deadline** (30 s by default, `seconds` per request up to 600): the runner sends `SIGINT` to gdb,
  which stops the program, and the stop's reason is `timeout`.
- **What needs the engine's index is refused honestly.** `breakAt()` on a code match, and `value(hole)`, throw
  `NotPorted` (the bench is replayed, as before), because the browser has no event patterns (`fn.calls`, `bin.calls`)
  yet. `breakAt()` on a function works since REWB-004 brought `bin.fn` (diary Step 4). `breakAt(address)`, `continue`, `regs`, `arg`, `read`, `frames` and `stop` work. A stop's `fn` is
  gdb's function name, where the original used its own index; for a program with its symbols the two agree.
- **The static base** is read in TypeScript from the ELF program headers (`elfStaticBase`), so the Rust crate (being
  changed by REWB-004) needed no new export.
- **Without a runner, `debug()` still throws `NotPorted`**, so `e-debugger` and `e-stream` stay replayed from their
  recordings, and the message names the runner.
- **Pairing in the page**: `#runner=<token>` is taken from the address bar before the page reads its hash, kept in
  sessionStorage, and sent to the worker after every reload (`POST runner/config`, a route `server.py` does not
  have). The Runner menu shows the pairing, and pairs by hand a page served elsewhere.

Evidence:
- `go test ./...` in `runner/`: demo:proto under real gdb gives the recorded stops; the checks; debug over HTTP.
- `web/src/test/runner.test.ts` (5 tests): the worker with the real runner (built and started by the test, reached
  through curl), where a QuickJS script's `debug()` gives `golden/ws/debugger.json`'s stops.
- `scripts/01-browser-check-runner.mjs`: the app served by the runner, paired from the printed URL, runs the same
  script from the browser's worker over synchronous XHR (6 stops, equal to the recording, 630 ms).

Not built: step 4 (the oracle and printing need a Mac with the Epson software) and step 5 (install, sign, lldb).
`e-debugger` runs live once the engine has `fn(…).calls(code.call(…))` (REWB-004) and the worker has the engine half
of `value(hole)`.
