# 09-goja-probe: a Go bench server with goja (go-go-goja) and the Rust crate

Three probes for the question "Can we port the backend to go, and use goja go-go-goja?" (diary Step 20). They use
the versions go-go-goja pins (`github.com/dop251/goja v0.0.0-20261103151521-97b96e1e55f5`, Go 1.26) and wazero
v1.9.0, all from the local module cache (`GOPROXY=off`).

| Probe | Question |
|---|---|
| `main.go` | Do the original's script libraries run unchanged in goja, and give the recorded values? |
| `rewrite-node.mjs` | Does `__ninq_rewrite` (acorn + rewrite.js) give the same text in goja as in V8? |
| `wazero/` | Does the browser's `rewb_wasm.wasm` run unchanged in Go (wazero)? |
| `rustlink/` | wazero vs the same crate linked natively with cgo vs Go's standard library, on the same work |

## Run

```sh
R=$(go env GOMODCACHE)/golang.org/toolchain@v0.0.1-go1.26.0.linux-amd64     # the cached Go 1.26.0
export GOROOT=$R GOTOOLCHAIN=local GOPROXY=off GOSUMDB=off                    # GOROOT: else 1.25.5's std is used
REPO=$(git rev-parse --show-toplevel)
$R/bin/go build -o /tmp/gojaprobe . && /tmp/gojaprobe $REPO /tmp/goja-out
node rewrite-node.mjs $REPO /tmp/goja-out/goja-rewrites.json
$R/bin/go run ./wazero $REPO
# the crate as a native static library (offline, outside the checkout's target/):
(cd $REPO/rust/rewb-wasm && CARGO_TARGET_DIR=/tmp/rewb-native cargo rustc --offline --release --lib --crate-type staticlib)
CGO_LDFLAGS=-L/tmp/rewb-native/release $R/bin/go build -o /tmp/rustlink ./rustlink && /tmp/rustlink $REPO   # [other.wasm]; INTERP=1 adds the interpreter
```

## Results (2026-12-05, x86-64 Linux)

`main.go`, all 40 recorded presets (a fresh runtime each; the libraries compiled once as `goja.Program`s):

```
40 presets: 26 scripts finished ok; 26 benches with the recorded title and tile ids
tiles: 46 with a value equal to the recording, 0 different, 95 plans (need the engine), 1 errors; 25 built by builders
mean per preset: context 13.6 ms, script 58.4 ms, builds 30.0 ms
```

- The 14 that did not finish asked the probe's door for something it does not answer: the engine (`run` ×9),
  `types_declare` (×3), `debug_start`, or `/bin/ls` (a file of the recording machine). The one tile error is
  `ui_tile_value`, the same kind. None is a goja error.
- The 9 live presets: every tile with a value equals the recording (capture 8/8; dsp 9, escpr 4, files 3, firmware 4,
  scan 3, state 2, unknown 5; traffic's tiles are all plans).
- Timings for the heavy presets (script + builds, goja) next to the recording's `ms` (the original: Python and native
  QuickJS, engine included): scan 1200 vs 110 ms, unknown 475 vs 158, dsp 397 vs 106, state 453 vs 61.
  Recompiling the libraries per runtime instead of reusing `goja.Program`s costs ~140 ms per preset (first run).

`rewrite-node.mjs`: `rewrites identical in goja and V8: 40; different: 0`.

`wazero/`: `rewb_version: 0.2.0`; `rewb_elf_open rc 0: {"file":1,"arch":"x86_64"}`; 26 sections, all 26 equal to
`debug/elf`'s (which lists 30: it also has the non-allocated ones).

`rustlink/`, corrected (diary Step 21): the fastest and the median of 25 runs each, on a machine with load ~3.5–5.6.
Both Rust builds use the crate's release profile (`opt-level = "s"`); `opt-level = 3` for both changed little
(native 91–97 ms, wazero 166–177 ms fastest).

```
per call: fastest / median                   bz2 4 MB             ELF sections
cgo (native static lib)           94.1ms / 121.9ms         22.5µs / 27.4µs
wasm in wazero (compiler)        177.4ms / 216.6ms         42.8µs / 45.5µs
go standard library              127.5ms / 211.2ms          6.2µs / 6.8µs

one empty call, fastest: cgo 40ns, wazero 67ns
```

wazero's compiled code takes ~1.8× the native time here, on both workloads; the call boundary is not the cause
(~10 calls per ELF operation × 67 ns < 1 µs of 43 µs). The interpreter (`INTERP=1`) took 6.5–9.7 s in the 5-run means, roughly 50–100× native.

Superseded first measurement (Step 20; a mean of 5 runs, the same busy machine; it understated wazero's cost):

```
input: 4393620 bytes, bz2 555837 bytes; ELF 16792 bytes
wazero: compile + instantiate 140ms (compiler), 20ms (interpreter)
bz2 decode equal: cgo=wasm true, cgo=go true, cgo=input true
sections (allocated): cgo 26, wasm 26, debug/elf 26
per call                         bz2 4 MB ELF sections
cgo (native static lib)          142.34ms       30.4µs
wasm in wazero (compiler)        173.87ms       35.3µs
wasm in wazero (interpreter)     6.46696s     1.3575ms
go standard library              105.24ms        6.3µs
```

The cgo build needed `runtime.LockOSThread()`: the crate keeps its answer (`OUT`) and its open files (`FILES`) in
thread-locals, and a goroutine may change OS threads between two cgo calls.
