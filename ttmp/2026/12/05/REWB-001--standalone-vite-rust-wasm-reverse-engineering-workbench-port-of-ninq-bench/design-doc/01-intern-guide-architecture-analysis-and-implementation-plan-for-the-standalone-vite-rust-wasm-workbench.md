---
Title: 'Intern guide: architecture, analysis and implementation plan for the standalone Vite + Rust/WASM workbench'
Ticket: REWB-001
Status: active
Topics:
    - frontend
    - wasm
    - rust
    - reverse-engineering
    - binary-formats
    - architecture
    - vite
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://imports/epson-driver-2026-12-05/tools/binqlib/elf.py
      Note: Object readers (with macho.py) to port onto the Rust object crate
    - Path: repo://imports/epson-driver-2026-12-05/tools/binqlib/engine.py
      Note: Plan engine (memo, evidence, ops) split into a TS engine plus Rust kernels
    - Path: repo://imports/epson-driver-2026-12-05/tools/binqlib/host.py
      Note: The QuickJS host and the __host door that the port reimplements
    - Path: repo://imports/epson-driver-2026-12-05/tools/ninqlib/bench.py
      Note: 'Runner and Workspaces: run/work/build/evaluate/refresh, state written into scripts'
    - Path: repo://imports/epson-driver-2026-12-05/tools/ninqlib/js/store.js
      Note: Store shared by page and server; reducers, diff, touches
    - Path: repo://imports/epson-driver-2026-12-05/tools/ninqlib/server.py
      Note: HTTP server whose role moves into the bench worker (routes, App, History, wire)
    - Path: repo://imports/epson-driver-2026-12-05/tools/ninqlib/ui/app.js
      Note: 'The page: dispatch/rebase/accept and the api() transport to replace'
    - Path: repo://tools/golden/record.py
      Note: Golden recorder (Section 21.2)
    - Path: repo://web/src/app/store.ts
      Note: Redux store; selectLocal is app.js rebase()
    - Path: repo://web/src/worker/app.ts
      Note: P0 bench worker (port of server.py App, replay mode)
ExternalSources: []
Summary: How the ninq reverse-engineering bench works today (browser page + Python server + QuickJS scripts + binary analysis engine), and a phased plan to make it a frontend-only Vite app (no backend) whose server role runs in a Web Worker and whose object-format parsing and binary analysis run in Rust compiled to WebAssembly.
LastUpdated: 2026-12-05T14:03:08.131059775-05:00
WhatFor: Onboarding an engineer to the ninq bench and to the port; the reference for implementation phases P0-P6.
WhenToUse: Before touching the port, when deciding where a piece of the Python original should live, and when reviewing a phase.
---

# Intern guide: the ninq reverse-engineering bench, and its standalone Vite + Rust/WASM port

This guide is for an engineer who has not seen the workbench before. Part I explains what the
system is and how a request travels through it, using the real source files that were imported
into this repository. Part II explains what "standalone, Vite-packaged, with Rust/WASM" means for
each piece, which decisions that forces, and what the code and interfaces should look like. Part III
is the phased implementation plan and the testing strategy. The appendices are reference material:
file index, HTTP routes, host requests, engine operations, and the feasibility measurement.

All paths below are relative to `imports/epson-driver-2026-12-05/` unless they start with
`ttmp/`, `golden/`, `tools/golden/`, `crates/` or `web/`. `web/`, `golden/` and `tools/golden/`
exist since phase P0 (Section 20); `crates/` is still a proposal.

---

## Contents

- Part I — The system as it is
  1. What the workbench is for
  2. The words you need
  3. The big picture: processes and files
  4. A workspace script, from text to tiles
  5. Plans, the host door and the engine
  6. The binary analysis core
  7. `ninq/fmt`: grammars for bytes, in plain JavaScript
  8. The store: actions, reducers, and who recomputes what
  9. The server: routes, worker, events, history
  10. The page: dock, widgets, shapes
  11. The agent
  12. Native dependencies and where they are used
- Part II — The standalone design
  13. What "standalone" requires
  14. Architecture overview
  15. Where every module goes
  16. Decisions
  17. Interfaces
  18. Key flows
  19. Repository layout and build
- Part III — Doing the work
  20. Implementation phases
  21. Testing and conformance
  22. Risks and open questions
- Appendices A–F

---

# Part I — The system as it is

## 1. What the workbench is for

The workbench (the project calls it **ninq bench**, started with `ninq ui`) is a browser
application for answering questions about compiled programs and binary data. A person (or an AI
agent working beside them) writes a short JavaScript **script** that asks things like "which
functions call `crc16`?", "show me `rx_byte` as pseudo-C", "decode this file as a PNG and check
its CRCs", or "which bytes of this blob does no known format explain?". The page shows the answers
as a dock of **tiles**: listings, call graphs, hex views with colored fields, tables, plots,
trees, sequence diagrams. Clicking, brushing or moving a slider in one tile updates the others.

The code comes in two layers, and both names appear everywhere. **binq** (`tools/binq.py`,
`tools/binqlib/`) is the original tool: JavaScript scripts that ask questions about Mac programs,
answered by a Python engine with evidence. **ninq** (`tools/ninq.py`, `tools/ninqlib/`) is built on
binq and reuses its script host, engine and lifters. It adds Linux ELF support, whole-binary
questions, listings, C types, annotations, `ninq/fmt` and the browser bench. "The workbench" in
this guide means ninq's bench together with everything it uses from binq.

Two things make it different from a disassembler like Ghidra or Binary Ninja:

- **The script is the whole story.** Every UI change (a tile moved, a row selected, the cursor
  moved, a parameter changed) is written back into the script file as a `.state({...})` call. A
  bench can be shared as one `.js` file and re-run from the command line.
- **Answers carry evidence.** Every answer says how sure it is (its **basis**: `proved`,
  `static`, `tested`, `observed`, `stated`) and which **assumptions** it used (A1–A14 in
  `tools/binqlib/engine.py: ASSUMPTIONS`, e.g. "A1: Calls keep the registers that the platform rules
  say they keep").

The screenshots in `scratch/story/` show it in use. `ravi-1.png` is a malware-triage bench on an
unknown blob: a ranges tile shows which byte spans decode as gzip/zip/ELF and which nothing
explains, an entropy plot sits beside it, and brushing the plot filters a strings table.
`jonas-1.png` reverse-engineers a DSP control protocol from a packet capture: messages lined up by
offset, a sequence diagram of who sent what, a hex view of one message, and a `yes / tested`
badge for a check.

A concrete script makes this tangible. This is a shortened version of
`tools/ninqlib/presets/b-navigate.js`:

```js
import { ui } from 'ninq/ui'

// demo:proto is a small Linux ELF built from tests/fixtures/ninq/demos/proto.c
const proto = bin('demo:proto')
ui.cursor('nav', { fn: 'rx_byte' })            // the bench's cursor starts in rx_byte()

export default ui.bench('Following one cursor: demo:proto', {
  calls: proto.callgraph().edges().as(ui.graph({ title: 'Call graph', dir: 'LR', sync: true })),
  code:  s => proto.fn(s.nav.fn).il('hlil').as(ui.listing({ title: `${s.nav.fn}()`, sync: true })),
  asm:   s => proto.fn(s.nav.fn).il('asm').as(ui.listing({ sync: true })),
  flow:  s => proto.fn(s.nav.fn).cfg().as(ui.graph({ dir: 'TB', sync: true })),
}).state({ layout: { split: 'row', sizes: [30, 40, 30], children: [/* … */] } })
```

Clicking a function in the call graph dispatches the action `{ type: 'nav/goto', fn: 'crc16' }`.
Only the tiles written as functions of the state (`s => …`) that read `nav.fn` are rebuilt; the
call graph is not recomputed. Section 8 explains how the system knows that.

**The task of this ticket** is to turn this into a standalone application: a static site built
with Vite that runs entirely in the browser, with no Python server, where the parsing of object
formats (ELF, Mach-O, …), disassembly and the rest of the binary analysis run in Rust compiled to
WebAssembly.

## 2. The words you need

These terms are used throughout. Each one is explained again where it first matters.

| Term | Meaning | Where it lives today |
|---|---|---|
| **workspace** | One JavaScript file: a script that ends with `export default ui.bench(...)`. Stored under `<state>/workspaces/<name>.js` (state is `.ninq/` by default). A workspace seeded from a preset is named after the preset without its group letter (`j-layout` → `layout`); that name is the one in `golden/ws/<name>.json`, in the tests and in the page's URL (`/#layout`). | `tools/ninqlib/bench.py: Workspaces` |
| **bench** | What a workspace shows: a title, tiles, and a saved state. | `js/ui.js: ui.bench` |
| **tile** | One query shown as one widget, e.g. `fn.il('hlil').as(ui.listing())`. | `js/ui.js: tileOf` |
| **builder** | A tile written as a function of the state, `s => …`. Built alone and rebuilt only when what it read changes. | `bench.py: Runner.build` |
| **plan** | A query recorded as plain JSON data: a list of nodes `{op, args}` and a root. Scripts build plans; they never compute. | `binqlib/js/prelude.js: planOf` |
| **op** | A named operation the engine knows, like `bin.open`, `fn.calls`, `rows.where`. ~170 of them. | `binqlib/engine.py: OPS`, `ninqlib/ops*.py` |
| **engine** | Python code that evaluates a plan node by node, memoizes, and collects evidence. | `binqlib/engine.py: Engine` |
| **host** / **door** | The Python object that runs one script in QuickJS; the door is the single function `__host(json) → json` through which JS asks Python for anything. | `binqlib/host.py: Host.door` |
| **evidence** | What an answer rests on: basis, assumptions, files read, unchecked calls. | `engine.py: Evidence` |
| **action / reducer / slice** | Redux-style state changes. An action is `{type: 'ns/name', …}`; a reducer is a pure function `(state, action) → state`; a slice is a named piece of state with its own reducers. | `js/store.js` |
| **cursor** | A slice with built-in reducers (`goto`, `back`, `forward`). `nav` is the default cursor; tiles with `sync: true` follow it. | `js/store.js: NAV` |
| **selector** | A pure derived value over the state, computed on page and server. | `ui.select` |
| **effect** | Server-side code run before reducers for an action type; may ask questions. | `ui.effect` |
| **feed / producer** | A list the server appends to while a producer runs (e.g. gdb stops). | `ui.feed`, `ui.producer` |
| **layer** | Annotations (renames, comments, tags, types) stored as JSON per binary, separate from analysis. | `ninqlib/layer.py` |
| **grammar** | A `ninq/fmt` description of a byte format; decodes, encodes, documents itself. | `js/fmt.js` |
| **shape** | The data shape a widget accepts (rows, tree, intervals, messages, edges, matrix, series, pixels, pair, object). | `js/shapes.js` |

## 3. The big picture: processes and files

Today the workbench is three cooperating runtimes in two processes:

```
Browser tab
┌──────────────────────────────────────────────────────────────────────────────┐
│ ui/index.html, ui/app.js (dock, menus), ui/widgets.js (general widgets)      │
│ js/store.js, js/shapes.js (the same files the server runs)                   │
└────────────────┬─────────────────────────────────────────────────────────────┘
                 │ HTTP JSON /api/...  (+ long-poll /api/events)
┌────────────────▼─ Python process: python3 tools/ninq.py ui --toy ────────────┐
│ server.py  Handler.api() routes; App: workspaces, runners, history,          │
│            events, revisions, worker thread                                  │
│ bench.py   Runner (one per workspace); Tools: a QuickJS context with         │
│            acorn, rewrite.js, store.js, shapes.js                            │
│ host.py    BenchHost / NinqHost / Host: a QuickJS context per run            │
│            JS: prelude.js ninq.js ui.js fmt*.js rewrite.js acorn.js          │
│            └─ __host(json): the door ──┐                                     │
│ engine.py  Engine + OPS registry ◀─────┘   ops.py, ops_*.py                  │
│ analysis   macho.py elf.py chained.py (LIEF)                                 │
│            lift_x86.py lift_arm64.py (Capstone), values.py state.py          │
│            flow.py explore.py callee.py prove.py (z3)                        │
│            index.py listing.py ctypes_c.py (pycparser)                       │
│            layer.py project.py debug.py (gdb)                                │
└────────────────┬─────────────────────────────────────────────────────────────┘
                 │ reads binaries and fixtures; writes .ninq/
                 ▼
            filesystem
```

What runs where:

- **The page** (`tools/ninqlib/ui/`) is vanilla JavaScript, no framework, no build step. It
  applies every action locally first with `store.js` (so the cursor moves at once), sends it to the
  server, and redraws only the tiles whose data changed.
- **The server** (`server.py`, standard-library `ThreadingHTTPServer`) owns the truth: workspace
  files, the action log, the revision number, and a background worker thread.
- **The script runtime** is QuickJS (the `quickjs` Python package). Every run of a script gets a
  fresh QuickJS context with binq's prelude, ninq's words, the `ninq/fmt` libraries and the `ui`
  words loaded (`ninqlib/host.py: NinqHost.context`).
- **The analysis** is Python: the engine evaluates plans, and the analysis core reads Mach-O and
  ELF files with LIEF, decodes instructions with Capstone, lifts them to an expression language
  and follows values through functions.

The command line (`tools/ninq.py`) can also run scripts without the page (`ninq run`, `ninq live`,
`ninq watch`, `ninq serve` for MCP). The port only needs the bench.

## 4. A workspace script, from text to tiles

Follow one request: the page opens a workspace with `GET /api/ws/<name>`. That calls
`server.py: App.run(name)`, which calls `bench.py: Runner.run(source, memory, budget, gen)`. The
steps are:

1. **Read the saved state.** `bench.py: read_state(source)` uses acorn (inside the `Tools`
   QuickJS context) to find the `ui.bench(...)` call and its trailing `.state({...})` literal.
2. **Rewrite operators.** `NinqHost.execute` passes the source through
   `js/rewrite.js: __ninq_rewrite`. Lambdas like `m => m.key === 'CopyMode' && m.address > 0x1380`
   cannot be *recorded* by calling them on stand-in values, because `===` and `&&` are not
   overridable in JavaScript. The rewrite turns `a === b` into `__op("===", a, b)`, `a && b` into
   `__logic("&&", a, () => (b))`, `if (x)` into `if (__test(x))`, template literals into
   `__tpl(...)`, and `import { a } from 'ninq/…'` into globals. With plain values the helpers
   behave like JavaScript; with plan values they record the operation.
3. **Execute.** The script runs inside `(async () => { … })()` in QuickJS, padded with 100,000
   newlines (`binqlib/host.py: OFFSET`) so that error line numbers can be mapped back to the
   script. Executing is quick: it only builds plans. `ui.bench(title, tiles)` sends
   `{do: 'ui_bench', bench}` through the door, which stores the bench description on the host.
4. **Classify tiles.** For each tile id, `Runner.run` records whether it is a builder
   (`kind: 'builder'`, the function is kept in a JS-side table `BUILDERS`) or a ready spec
   (`{kind, opts, plan}`, `{kind, opts, bound}` for state-bound tiles, `{kind, opts, value}` for
   values already decoded in the script, `controls`, `tray`, `gallery`).
5. **Work tiles out.** `Runner.work(ids, budget, gen)` computes tiles one by one. A builder is
   first built (`__ninq_build(id)` runs the function on the current state and records which state
   paths it read). Then `Runner.evaluate` turns the spec into a value: a `plan` goes to
   `host.work_out` → `engine.run(plan)`; a `bound` tile gets no value (the page computes it from the
   state). Each finished tile gets a SHA-1 `hash` of `[kind, opts, value, error, context, evidence]`;
   the page redraws a tile only when its hash changes.
6. **Budget.** If the request has used up `--budget` seconds (default 1), the remaining tiles are
   returned with `status: 'loading'` and queued for the worker thread, which sends them later as
   `tiles` events.
7. **Reply.** The JSON reply (`Runner.run`'s `out` dict) contains the title, state, tiles, the
   declared params, the set of state paths the script read (`reads`), the paths tiles bind to
   (`binds`), slices, keys, effects, selectors, producers, a manifest of what runs where (`store`),
   and `pending` ids. `server.py: wire()` cuts big values before sending (rows beyond a page, big
   trees); the page asks for more with `POST /api/ws/<name>/tiles/<id>/query`.

A tile that fails does not take the bench down: `Runner.evaluate` catches the exception and sets
`error` on that tile.

## 5. Plans, the host door and the engine

### 5.1 What a plan is

Scripts never compute; they record. `bin('demo:proto').fn('crc16').info()` creates three plan
nodes. `prelude.js: planOf(value)` flattens them into JSON (ids are assigned parent-first):

```json
{
  "nodes": [
    { "op": "fn.info",  "kind": "…", "args": { "of":   { "k": "ref", "id": 1 } } },
    { "op": "bin.fn",   "kind": "Function",
      "args": { "of": { "k": "ref", "id": 2 }, "name": { "k": "lit", "v": "crc16" } } },
    { "op": "bin.open", "kind": "Binary",   "args": { "path": { "k": "lit", "v": "demo:proto" } } }
  ],
  "root": { "k": "ref", "id": 0 }
}
```

An argument is one of: `lit` (JSON value; `{"$big": "…"}` for BigInt, `{"$bytes": "hex"}`,
`{"$regex": …}`), `ref` (another node), `arr`, `obj`, `pattern` (a code pattern such as
`code.call('Name', $.a)`), `lambda` (a recorded function: a body plan plus the id of its
stand-in parameter, whose uses appear as `bound` nodes), or `live` (a real JavaScript function the
engine must call back; see 5.3). The answer for this plan is, from
`examples/01-first-script.js`'s captured output on the toy driver:

```json
{ "name": "CRasterToESCP::InitializeSkipPageSettings()",
  "address": "0x1330", "size": 256, "blocks": 1, "complete": true }
```

### 5.2 The door

Everything a script can do besides building plans goes through one function. In
`binqlib/host.py`:

```python
def context(self):
    js = quickjs.Context()
    js.set_memory_limit(MEMORY)                 # 256 MiB
    js.set_max_stack_size(8 * 1024 * 1024)
    js.add_callable('__host', self.door)        # the only door
    js.eval(PRELUDE.read_text())
    ...

def door(self, text):
    request = json.loads(text)                  # {"do": "report", "plan": {...}} etc.
    value = getattr(self, 'do_' + request['do'])(request)
    return json.dumps({'ok': True, 'value': big(value)})   # or {'ok': False, 'error', 'hint'}
```

On the JavaScript side (`prelude.js`), `ask(request)` JSON-encodes, calls `__host`, and throws a
`BinqError` with the hint when `ok` is false. Appendix C lists every `do:` request and which JS
file sends it. The important property for the port: **the door is synchronous and JSON-only.**
Anything that implements `door(json) → json` can replace Python.

### 5.3 The engine

`binqlib/engine.py: Engine.run(plan)` evaluates the root and returns `(json_value, evidence)`.
The core is about 150 lines:

```python
def node(self, i):
    n = self.nodes[i]
    key = self.key(i)            # sha256 of [op, args' keys]; None inside lambdas / with live parts
    if self.check is not None:
        self.check()             # cancellation: raises Cancelled if a newer request bumped the gen
    if key is not None and (key, self.strict) in self.memo:
        value, evidence = self.memo[key, self.strict]
        self.stack[-1].merge(evidence)
        return value
    if n['op'] == 'bound': return self.bound[n['args']['id']['v']]     # a lambda's parameter
    self.stack.append(Evidence())
    try:     value = OPS[n['op']](self, n['args'])     # the op pulls its args with g.value(...)
    finally: evidence = self.stack.pop()
    self.stack[-1].merge(evidence)                      # basis = weakest of the parts
    if key is not None: self.memo[key, self.strict] = (value, evidence)
    return value

def apply(self, fn, item):                  # run a recorded or live lambda on one item
    if fn['k'] == 'live':
        self.stack[-1].lower('static')
        return self.host.call_live(fn['id'], self.json(item))   # back into QuickJS (re-entrant!)
    self.bound[fn['id']] = item
    return self.value(fn['body'])
```

Three things to notice:

- **Memoization by content.** The key of a node is a hash of its op and its arguments' keys, so
  the same question asked by two tiles or two runs is answered once while the host lives.
  `Runner` keeps its host across runs unless it becomes stale, so the memo survives re-runs.
- **Evidence flows upward.** Each op works inside its own `Evidence` frame; ops call
  `g.rely(value, assumptions)` or `g.uses(binary)` to record what they relied on; merging takes the
  weakest basis (`BASES = ['stated', 'observed', 'tested', 'static', 'proved']`).
- **Values are not JSON.** Between ops, values are Python objects: `Fn(binary, address)`,
  `Hit(fn, event, holes)` (a match of a pattern in a function's flow), `CV(expr, ctx)` (a value
  from compiled code over the expression pool in `values.py`), `Unknown(why)`, `MachFile`, `Job`
  (an ESC/P-R print stream). Only the final result is converted with `Engine.json`. **This is the
  most important fact for the port** (Section 16, decision D3).

### 5.4 Re-entrancy

A live lambda runs real JavaScript in the script's QuickJS context. That JavaScript may itself
call `run()` or `report()`, which goes through the door into `host.work_out`, which runs a nested
plan on the same engine. `Host.work_out` saves `engine.nodes/keys/stack/bound`, runs, and restores
them. Any replacement must support engine → JS → engine nesting.

## 6. The binary analysis core

This is the part the user asked to move to Rust/WASM. It is about 5,000 lines of Python in
`tools/binqlib/` and `tools/ninqlib/`. Read it bottom-up:

**Loading (`macho.py`, `chained.py`, `elf.py`).** `MachFile(path)` parses a (possibly fat) Mach-O
with LIEF; `.arch(name)` returns a `Binary` for one slice. `Binary` is the small interface the
rest uses:

```
Binary
  sections        [(start, end, name, segment, raw)]       segments [(start, end, name, bytes)]
  read(address, size) -> bytes                              u64(address)
  constant(address, size) -> bytes | None   (read-only sections only, not import slots)
  names {address: demangled}     by_name {name: address}
  functions [sorted starts]      function_names     function_end(start)     text_end
  find_functions(glob)           function(pattern)  symbol(name)
  pointer_imports                stubs              code_name(address)
  string_at(address)           all_strings                  section_at(address)
```

Mach-O specifics: chained fixups are unpacked into the segment copies so pointers read as real
addresses (`Binary._unpack_pointers` + `chained.read`), function starts come from
`LC_FUNCTION_STARTS`, names are demangled with one `c++filt` subprocess call. `elf.py: ElfBinary`
implements the same interface for Linux (PLT stubs and GOT slots as imports, `.rodata` strings,
`discovered()` functions found by following calls when symbols are missing, `main_address()` by
pattern-matching `_start`). `elf.py: open_program(path)` picks the right class.

**Decoding and lifting (`lift_x86.py`, `lift_arm64.py`, `lifters.py`).** Capstone decodes one
instruction at a time (`Lifter.decode(data, address)`); `Lifter.flow(insn)` classifies it (next,
jump, branch, call, icall, ret, stop); the lifter's per-mnemonic code updates a symbolic `State`
(`state.py`): registers and memory as **expressions**.

**Expressions (`values.py`).** `E(op, width, args)` objects are hash-consed in a global pool
(`_raw`), so equal expressions are the same object; `make()` simplifies (`fold`, offsets, sizes).
Leaves are `const`, `reg`, `load`, `result` (of a call), `input`, `phi`, `unknown`, … The text form
(`text(e)`) is what listings show, e.g. `load64((arg0 + 40))`.

**Flow (`flow.py`).** `Flow(binary, address)` splits a function into `Block`s, runs the lifter
over them, merges states with `phi`s, and records **events**: calls (with target name and argument
expressions), stores, branches, returns. `incomplete` lists what it could not follow; `analyze()`
caches flows on the binary.

**Exploring and proving (`explore.py`, `prove.py`).** `Explorer` enumerates paths and outcomes
for `fn.summarize`; `prove.py` decides equality of two formulas either **exhaustively** (numpy
evaluation over all inputs up to 24 bits) or with **z3** (`z3_equal`, `satisfiable` for pruning
infeasible paths).

**Calls into other code (`callee.py`).** Checks assumptions A2/A12/A14 by tracking what a called
function does with pointers it receives (a taint-style walk with its own small lifter use).

**Whole-binary index (`ninqlib/index.py`).** A linear sweep with Capstone over every function:
direct calls, tail jumps, calls through import slots, and addresses formed in code (rip-relative
on x86-64, `adrp` + `add/ldr` on arm64). Gives `callers`, `callees`, `refs`.

**Listings (`ninqlib/listing.py`).** Four levels like Binary Ninja's ILs: `asm` (Capstone text),
`llil` (what each instruction changes, replayed through the lifter), `mlil` (the flow's events),
`hlil` (events as pseudo-C statements with labels and gotos; no structuring into if/while).

**C types (`ninqlib/ctypes_c.py`).** Parses C declarations with pycparser and computes LP64
layouts; used by `bin.types.declare`, `v.field(base, 'Struct.member')`, `types.decode`.

**Annotations (`ninqlib/layer.py`).** One JSON file per binary (named by SHA-256 and processor)
under `.ninq/layers`; every change records author, reason, confidence, basis; kinds are rename,
rename-value, comment, tag, type-fn, type-value, types, highlight, note, table, pin.

**Projects (`ninqlib/project.py`).** Several binaries as one: imports land on exports; a
`dlsym(…, "Name")` result stored in an object member and later called is a "link by name"
(assumption L1); virtual calls go to every class's method in that vtable slot.

**Watching programs run (`ninqlib/debug.py`).** `ninq crash` and `debug()` drive gdb's machine
interface (lldb on macOS). Crash reports use the macOS `.ips` shape.

**Actions (`ninqlib/actions.py`, `ops_actions.py`).** `emit.*` writes files, `patch(bin)…`
encodes `ret`/`nop`/`jump`/raw bytes for x86-64 and arm64 into a copy, `install` copies it into
place with rollback; all dry runs unless `--apply` and the matching `--allow` ability.

**Bench helpers (`ninqlib/ops_ui.py`).** `bin.sections` (with Shannon entropy), `bin.bytes`,
`fn.cfg` (graph of blocks), `fn.context`, `bin.stringRefs`, `bin.importCalls`, `files.bytes`,
`files.list`, `types.decode`.

## 7. `ninq/fmt`: grammars for bytes, in plain JavaScript

`js/fmt.js` (1,965 lines), `js/fmt_formats.js` (ELF, PNG, gzip, ZIP, pcap/pcapng, Intel HEX,
S-records, ESC/P-R, and network layers) and `js/fmt_tools.js` (explore, scan, frames, sessions,
`toKaitai`, `toC`) are a complete binary-format toolkit written in JavaScript. A grammar decodes
with spans and issues, encodes, documents itself and becomes tiles:

```js
import { struct, magic, u8, u16, bytes, enumOf, crc16, decode, src } from 'ninq/fmt'
const Frame = struct('Frame', {
  sync: magic([0xaa, 0x55]),
  len:  u8.derive(r => r.body.length),
  cmd:  enumOf(u8, { ping: 1, read: 2, write: 3 }),
  body: bytes(r => r.len),
  crc:  u16.check(crc16('modbus').over('len', 'cmd', 'body')),
}).endian('be')
const f = decode(src.bytes([0xaa, 0x55, 2, 2, 0, 0x10, 0x90, 0xa1]), Frame)
f.cmd.run()   // 'read'
```

The libraries talk to the host through exactly three requests (verified with
`grep -o "do: '[a-zA-Z_.]*'" js/fmt*.js`):

| request | what Python does today (`ninqlib/host.py`) |
|---|---|
| `fmt_read {path, from, size}` | reads up to 64 MiB of a permitted file, returns base64 + name, size, mtime |
| `fmt_glob {pattern}` | lists permitted files matching a glob (max 10,000) |
| `fmt_codec {codec, mode, b64, stream}` | zlib / deflate / gzip / lzma / xz / bz2, decode or encode |

So `ninq/fmt` is already portable: give it a file system and those codecs and every `i-*` preset
(formats, captures, firmware, the DSP protocol) works in a browser. This is the cheapest large win
of the port.

## 8. The store: actions, reducers, and who recomputes what

`js/store.js` is loaded by both the page and the server (the server evaluates it inside the
`Tools` QuickJS context and calls it with `Tools.store(name, *args)`). It defines:

- **State shape:** `{ layout, closed, selection, params, nav, look, views, <slice>… }`. `layout`
  is a tree of `{split: 'row'|'col', sizes, children}` and `{tabs: [ids], active}`.
- **Built-in actions** (`ROOT`): `layout/set|dock|close|open|activate`, `selection/set`,
  `params/set`, `views/set|reset`, `look/set|color|view`, `edit/set`, `files/changed`,
  `feeds/start|stop`, `running/set`; cursor actions `nav/goto|back|forward`; and
  `<slice>/<reducer>` for script-declared slices.
- **`reduce(state, action, slices, ctx)`**: applies one action. Script reducers arrive as
  *source text* and are compiled with `new Function`. They must be pure because they are shipped to the page:
  when a script declares a slice, `js/ui.js` runs `js/rewrite.js: pure()` on each reducer's source
  and refuses one that uses anything besides its arguments and an allowlist of globals (`Math`,
  `JSON`, `Object`, `Array`, …; `Math.random` is refused). See D11 for why this check is not a
  sandbox.
- **`diff(a, b)`**: the dotted paths whose values differ.
- **`touches(changed, reads)`**: whether any changed path is, contains, or is inside a read path.

The recomputation rule, implemented in `server.py: App.dispatch` and mirrored in
`ui/app.js: dispatch`:

```
changed = diff(stateBefore, stateAfter)
if touches(changed, scriptReads):        re-run the whole script            ("rerun: script")
elif any builder whose reads ∩ changed:  rebuild only those tiles           ("rerun: tiles")
else:                                    nothing on the server; the page redraws bound tiles
```

Example: in `b-navigate.js`, moving within a function changes `nav.address`. No builder reads
`nav.address` (they read `nav.fn`), and the listings are bound to the cursor with `sync: true`, so
the page just moves a highlight: no request work at all. Clicking another function changes
`nav.fn`: the four builders that read it are rebuilt; the call graph is not.

## 9. The server: routes, worker, events, history

`server.py` (941 lines) is the piece the port turns into a Web Worker. Its responsibilities:

- **Routes** (`Handler.api`, full list in Appendix B): `GET /api/info`, `GET /api/events`,
  workspaces, the agent, and per-workspace `GET /api/ws/<n>`, `PUT …/script`, `POST …/state`,
  `POST …/dispatch`, `…/prefetch`, `…/refresh`, `GET …/docs`, `POST …/tiles/<id>/query`,
  `GET …/blame`, `POST …/restore`, proposals, `…/undo|redo`, `GET …/history`, `POST …/apply`,
  `POST …/eval`.
- **Events.** `App.event(kind, **data)` appends to a list of the last 500 events with a sequence
  number; the page long-polls `GET /api/events?since=<seq>&wait=10`. Kinds include `tiles`,
  `state`, `workspaces`, `applied`, `eval`.
- **The worker thread** (`App.work_loop`). Jobs: `tiles` (finish pending tiles), `refresh`,
  `prefetch` (hovering a call warms the memo), `produce` (run a feed producer). A newer job for the
  same bench and kind replaces an older one; prefetch runs last.
- **Cancellation by generation.** Every request bumps `Runner.gen`; `Runner.watching(gen)` sets
  `engine.check` to raise `Cancelled` when the generation moved on, so older work stops between
  two plan nodes.
- **History.** `History` is an append-only JSON-lines log per workspace
  (`<state>/workspaces/.history/<name>.jsonl`) of `{kind: do|undo|redo|script, by, actions,
  before, after}`. Undo applies `patch(state, before, changed_paths)`, i.e. it restores only the
  paths that step changed, leaving other people's and streams' changes alone.
- **Revisions.** `App.revs[name]` orders state snapshots so that several pages on one bench stay in
  step; the page drops snapshots older than its `rev`.
- **Watching files.** `App.watch_loop` polls the mtimes of files that tiles read every 1.5 s and
  dispatches `files/changed`.
- **Proposals.** The agent can work on a copy `<name>.proposal`; the page shows a banner to accept
  or reject.
- **Project scope.** Slices with `scope: 'project'` are stored in `<state>/workspaces/.project.json`
  and shared by every bench.

## 10. The page: dock, widgets, shapes

`ui/app.js` (1,381 lines) holds the page state `S`, talks to the server through
`api(method, path, body)` (a `fetch` wrapper), and implements optimistic updates:

```js
function dispatch(actions) {
  const next = reduceAll(S.local, actions)          // Store.reduce, same reducers as the server
  const changed = Store.diff(S.local, next)
  if (!changed.length) return
  S.local = next; S.inflight.push(actions); paint() // draw at once
  chain = chain.then(async () => {
    const out = await api('POST', `ws/${name}/dispatch`, { actions, client: CLIENT })
    S.inflight.shift(); accept(out)  // server state + new tiles; rebase() re-applies in-flight
  })
}
```

Widgets are functions in a registry `R[kind] = (tile, element, value, opts) => { … }`. `app.js`
defines the code-oriented ones (`listing`, `code`, `graph`, `hex`, `struct`, `diff`, `table`,
`bars`, `heat`, `ribbon`, `tree`, `json`, `markdown`, `docs`, `badge`, `controls`, `buttons`,
`tray`, `notebook`, `path`); `widgets.js` adds general-purpose ones (`ranges`, `timeline`, `plot`,
`inspector`, `structdiff`, `tree`, `icicle`, `treemap`, `sunburst`, `sequence`, `matrix`,
`sankey`, `pixels`, `log`, `pivot`, `board`, `gallery`). Graph layout, SVG drawing and hex views
are hand-written; there are no third-party UI libraries.

`js/shapes.js` defines the data shapes and the filter/sort/page/pivot operations over them; the
server uses the same file to answer `tiles/<id>/query` for big values (rows by page, tree children
on demand, intervals by window with a minimap overview).

## 11. The agent

`ninqlib/agent.py` gives the sidebar a model with one tool, `eval(code)`, which runs JavaScript
after the workspace script (`Runner.eval`), so the script's variables are in scope. Through
`eval` the agent can query binaries, add/dock/close tiles, dispatch actions, undo, create
workspaces and apply changes; everything is logged as the agent's. Providers: `anthropic` (raw
HTTP to the Messages API with `ANTHROPIC_API_KEY`, default model `claude-sonnet-5-5` via
`NINQ_MODEL`, at most 16 tool steps, results cut at 12,000 characters) and `mock` (runs code
blocks from the message, for tests). `ui/agent.md` is the system guide given to the model.

## 12. Native dependencies and where they are used

This table is the inventory the port must replace. It was produced with `grep` over the imported
sources (diary Step 2).

| Dependency | Used in | For | Browser replacement (Part II) |
|---|---|---|---|
| `quickjs` (Python binding) | `binqlib/host.py`, `ninqlib/host.py`, `bench.py` | sandboxed script runtime; tools context | QuickJS compiled to WASM (`quickjs-emscripten`) for scripts; plain JS for tools |
| `lief` | `macho.py`, `elf.py` | Mach-O / ELF parsing | Rust `object` crate + ported `chained.py` |
| `capstone` | `lift_x86.py`, `lift_arm64.py`, `callee.py`, `index.py`, `elf.py`, `listing.py` | instruction decoding, operand details | Rust `iced-x86` (x86-64); an arm64 decoder crate (to choose) |
| `z3-solver` | `prove.py` | formula equality, path feasibility | Rust exhaustive evaluator; z3 WASM optional |
| `numpy` | `prove.py`, `emucheck.py` | vectorized exhaustive evaluation | plain Rust loops |
| `pycparser` | `ctypes_c.py` | C declarations | Rust C-declaration parser |
| `unicorn` | `emucheck.py` | test harness comparing lifter vs emulator | native-only Rust test tool (not shipped) |
| `c++filt` (subprocess) | `macho.py: demangle`, `elf.py` | C++ demangling | Rust `cpp_demangle` |
| `zlib`, `lzma`, `bz2` (stdlib) | `ninqlib/host.py: do_fmt_codec` | codecs for `ninq/fmt` | Rust `miniz_oxide`, `lzma-rs`, a pure-Rust bzip2 decoder |
| `gdb` / `lldb` | `ninqlib/debug.py` | crash capture, live debugging | not possible in a browser: an emulator in Rust runs the debugger presets (D14); crash reports are recorded at fixture-build time |
| `cc` (system compiler) | `ninqlib/demos.py`, `toy.py` | builds demo binaries at startup | build-time script; ship prebuilt fixtures |
| `http.server`, threads | `server.py` | serving, worker | Web Worker + `postMessage` |
| filesystem | everywhere | workspaces, layers, history, inputs | OPFS + user-granted files |
| `urllib` to api.anthropic.com | `agent.py` | the agent | `@anthropic-ai/sdk` from the browser with a user-supplied key |

---

# Part II — The standalone design

## 13. What "standalone" requires

"Standalone Vite-packaged" means: `vite build` produces a folder of static files (HTML, JS, CSS,
`.wasm`, bundled fixtures) that can be served by any static host or opened from a local preview
server, with **no Python and no backend** (decision D12: the app is frontend only). That has
consequences for every part of Part I:

- **No server process.** The server's role (owning state, running scripts, the worker thread)
  must move into the browser. The right place is a **Web Worker**, so long analyses never freeze
  the page.
- **No filesystem.** Workspaces, history, layers and project state need browser storage. Input
  binaries arrive by drag-and-drop, file picker, or (in Chromium) a granted directory.
- **No native libraries.** LIEF, Capstone, z3, pycparser, numpy must be replaced by code that
  compiles to WebAssembly or runs as JavaScript. This is where Rust comes in.
- **Untrusted scripts.** Workspaces can be shared and the agent writes code. Today QuickJS is the
  sandbox: a script can only reach the door. That property must survive, because in the browser
  the alternative (running scripts as page JavaScript) would give them `fetch`, storage and the
  API key.
- **Things that cannot exist.** Attaching gdb to a process, installing patched binaries, ad-hoc
  code signing, the MCP server, the Binary Ninja backend. These are dropped (D12). The two
  debugger presets survive anyway: they run on an emulator instead of gdb (D14).

## 14. Architecture overview

```
┌─ Browser tab (main thread) ────────────────────────────────────────────────────────────────┐
│ index.html + app.css                                                                       │
│ React page (ui/*.tsx) + Redux Toolkit; RTK Query caches what the worker sent (D10)         │
│ legacy/: the original widget renderers behind a bridge, replaced one by one                │
│ shared/store.js, shared/shapes.js (verbatim, imported from the original)                   │
│ client.ts: request(method, path, body) <-> postMessage; onEvent(cb)                        │
└────────────────────────────────────────────┬───────────────────────────────────────────────┘
                                             │ structured-clone messages
┌────────────────────────────────────────────▼──────────── Bench worker (module Web Worker) ─┐
│ router.ts      same routes as server.py Handler.api (Appendix B)                           │
│ app.ts         App: workspaces, runners, revisions, events, job queue, history             │
│ bench.ts       Runner: run / work / build / evaluate / refresh / prefetch / apply          │
│ tools.ts       acorn, rewrite.js, shapes.js as plain JS; store.js in QuickJS (D11)         │
│ host.ts        one QuickJS-WASM context per run: door(json) -> handlers (Appendix C)       │
│   └ in QuickJS: prelude.js ninq.js ui.js fmt.js fmt_formats.js fmt_tools.js                │
│ engine/        plan evaluator (TS): memo, evidence, generic ops (rows.*, doc.*, ...)       │
│   └ ops/*.ts   analysis ops = thin wrappers over the Rust core                             │
│ vfs.ts         paths -> bytes: bundle (demos, fixtures), OPFS files, granted dirs          │
│ opfs.ts        workspaces/*.js, .history/*.jsonl, layers/*.json, .project.json             │
│ agent.ts       Messages API loop with one tool, eval(code)                                 │
│ debug.ts       debug() sessions over the emulator in the Rust core (D14)                   │
│      │ synchronous calls (wasm-bindgen)                                                    │
│ ┌─ rewb-core.wasm (Rust) ────────────────────────────────────────────────────────────────┐ │
│ │ loader (object: ELF, Mach-O, fat, chained fixups, PLT/stubs), demangle, strings        │ │
│ │ disasm (iced-x86, arm64 decoder), lift -> expr pool, flow, explore, callee, prove      │ │
│ │ index (calls, refs), listing (asm/llil/mlil/hlil), cfg, ctypes (C decls, LP64)         │ │
│ │ codecs (zlib/deflate/gzip, lzma/xz, bzip2), entropy, patch encoders                    │ │
│ │ emu: runs a program on the lifted IL with libc stubs, for the debugger (D14)           │ │
│ └────────────────────────────────────────────────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────────────────────────────────────────────┘
```

The guiding idea: **keep the seams the original already has.** The page already talks to the
server through a handful of JSON routes, so the page keeps those routes and only the transport
changes. Scripts already talk to Python through one JSON door, so scripts keep the door and only
its implementation changes. All JavaScript that already runs in both places (`store.js`,
`shapes.js`) or only inside QuickJS (`prelude.js`, `ninq.js`, `ui.js`, `fmt*.js`, `rewrite.js`) is
reused **unchanged**. What gets rewritten is the Python: the server and bench runner become
TypeScript in a worker, and the analysis becomes Rust.

## 15. Where every module goes

| Original | Lines | New home | Treatment |
|---|---|---|---|
| `ui/index.html`, `app.css` | 369 (css) | `web/index.html`; `app.css` imported from the original | `index.html` rewritten for React; `app.css` unchanged (alias `@ninq`) |
| `ui/app.js` | 1381 | `web/src/ui/*.tsx`, `web/src/app/*.ts` | rewritten in React + Redux Toolkit/RTK Query (D10); its renderers (lines 533–1054) are extracted unchanged into `web/src/legacy/coreWidgets.js` by `web/scripts/extract-legacy.mjs` |
| `ui/widgets.js` | 1249 | imported from the original | unchanged, behind `web/src/legacy/bridge.ts`; replaced widget by widget with React components |
| `js/store.js`, `js/shapes.js` | 345 + 412 | imported from the original | unchanged; a side-effect import sets `globalThis.NinqStore` / `NinqShapes`, typed by `web/src/shared/ninq.ts`; from P1 the worker evaluates `store.js` in its QuickJS tools context (D11) |
| `js/rewrite.js`, `js/vendor/acorn.js` | 388 + vendor | worker `tools.ts` and inside QuickJS | verbatim |
| `binqlib/js/prelude.js`, `js/ninq.js`, `js/ui.js`, `js/fmt*.js` | 736 + 485 + 696 + 3267 | loaded into QuickJS as `?raw` strings | verbatim |
| `server.py` | 941 | `web/src/worker/app.ts`, `router.ts`, `history.ts` | port to TypeScript |
| `bench.py` | 850 | `web/src/worker/bench.ts`, `workspaces.ts`, `tools.ts` | port |
| `binqlib/host.py`, `ninqlib/host.py` | 299 + 374 | `web/src/worker/host.ts` | port; QuickJS via `quickjs-emscripten` |
| `binqlib/engine.py` | 1666 | `web/src/worker/engine/` (core + generic ops) and Rust kernels | split (D3) |
| `ninqlib/ops.py`, `ops_types.py`, `ops_ui.py`, `ops_evidence.py` | ~1300 | `web/src/worker/engine/ops/*.ts` over Rust | port |
| `macho.py`, `chained.py`, `elf.py` | 691 | `crates/rewb-core/src/loader/` | port onto `object` |
| `lift_x86.py`, `lift_arm64.py`, `lifters.py`, `state.py`, `values.py` | ~1750 | `crates/rewb-core/src/{lift,expr,state}` | port |
| `flow.py`, `explore.py`, `callee.py`, `match.py` | ~1600 | `crates/rewb-core/src/{flow,explore,callee,matcher}` | port |
| `prove.py` | 199 | `crates/rewb-core/src/prove.rs` | exhaustive part ported; z3 optional (D5) |
| `ninqlib/index.py`, `listing.py` | 354 | `crates/rewb-core/src/{index,listing}.rs` | port |
| `ninqlib/ctypes_c.py`, `binqlib/ctypes_.py` | 281 | `crates/rewb-core/src/ctypes/` | port (D4) |
| `ninqlib/layer.py` | 133 | `web/src/worker/layer.ts` | port; JSON files in OPFS |
| `ninqlib/project.py` | 175 | Rust link analysis + TS orchestration | port, Phase 4 |
| `binqlib/docs.py` (`doc.plist/ppd/json`) | 131 | TS + a plist parser | port, Phase 4 |
| `ninqlib/actions.py`, `ops_actions.py` | 426 | TS: `emit.*` → downloads; `patch` → Rust encoder + download | partial, Phase 5; `install`/`sign` dropped |
| `ninqlib/agent.py` | 191 | `web/src/worker/agent.ts` | port to `@anthropic-ai/sdk` |
| `ninqlib/debug.py` | 334 | `web/src/worker/debug.ts` over the Rust emulator | `Session._step` ported; gdb/lldb replaced by the emulator (D14); `record_crash` runs at fixture-build time only; reading `.ips` crash reports stays (`ops_evidence.py: crash.open`) |
| `ninqlib/mcp.py`, `binja.py`, `binqlib/printer.py`, oracle ops | ~350 | — | dropped |
| `ninqlib/demos.py`, `toy.py` | 234 | `tools/golden/prepare.sh` (runs them from the original) | prebuilt demos and fixtures, copied to `web/public/bundle/` in P1 |
| `binqlib/cache.py` | 115 | IndexedDB answer cache | optional, Phase 6 |
| `binqlib/emucheck.py` | 193 | `crates/rewb-core/tests/emucheck.rs` (native, `unicorn-engine`) | test only |

## 16. Decisions

Each record states the context, the options, the decision and its consequences. "Proposed" means
it should be confirmed in the first review of this guide.

### D1 — The server becomes a Web Worker that speaks the same routes (proposed)

- **Context.** `app.js` calls ~25 routes with `fetch` and long-polls events. The server logic
  (state ordering, history, budgets, the job queue) is independent of HTTP.
- **Options.** (a) Rewrite the page against a new API. (b) Keep the route vocabulary and replace
  the transport: `client.request('POST', 'ws/x/dispatch', body)` posts a message; the worker's
  router dispatches it to the same handlers. (c) A Service Worker that intercepts `fetch('/api/…')`.
- **Decision.** (b). It keeps `app.js` changes to two functions, keeps the Python tests' route
  names meaningful for the conformance suite, and lets events be pushed instead of polled. (c)
  would let `app.js` run unchanged, but service workers are not allowed to run long synchronous
  work and their lifetime is controlled by the browser, which does not fit a stateful engine.
- **Consequences.** Events become pushed messages, so the 10-second long-poll disappears. A
  multi-tab version later needs a SharedWorker or leader election (D8).

### D2 — Scripts run in QuickJS compiled to WebAssembly inside the worker (proposed)

- **Context.** Scripts and agent code are untrusted. Today QuickJS gives a 256 MiB memory limit,
  an 8 MiB stack limit, no ambient capabilities, and the line-number scheme of `host.py: first_line`.
- **Options.** (a) `quickjs-emscripten` in the bench worker. (b) Run scripts with
  `new Function` in a separate worker, removing dangerous globals. (c) A JS-in-JS interpreter.
- **Decision.** (a). Only (a) keeps the sandbox, memory limits and an interrupt handler, and runs
  the existing prelude/rewrite code with the same engine it was written and tested against.
  Removing globals in (b) is not a reliable sandbox (`fetch` can be recovered from many
  prototypes, and `importScripts` / `WebAssembly` remain). (c) is far too slow.
- **Consequences.** Every door call marshals JSON strings across the QuickJS boundary, as today.
  Large byte transfers (`fmt_read` of tens of MB as base64) are slow; Phase 6 should pass bytes as
  `ArrayBuffer`s instead. Debugging scripts with browser devtools is not possible; errors keep
  ninq's own messages.

### D3 — The plan engine stays in TypeScript; analysis is a Rust kernel behind handles (proposed)

- **Context.** Engine values between ops are rich objects (Section 5.3), and the engine is
  re-entrant through live lambdas (Section 5.4).
- **Options.** (a) Port the whole engine and every op to Rust; live lambdas call back from Rust
  into JS. (b) Port the engine core and the generic ops (`rows.*`, `value.*`, `doc.*`, `text.*`,
  `strict`, `expect`, `why`, `claim`, `suite`, `stream.*`) to TypeScript; analysis ops become TS
  wrappers that call Rust functions returning JSON plus integer **handles** to Rust-side objects
  (functions, flows, hits, expressions).
- **Decision.** (b). With (a), a live lambda means Rust → JS → door → Rust while the first Rust
  call still holds `&mut` state; wasm-bindgen detects this and panics ("recursive use of an
  object"), so the engine would need interior mutability everywhere. With (b) all re-entrancy
  happens in TypeScript, which handles it naturally, and Rust functions never call out. Generic ops
  are simple list/dict code that is easier to keep identical to Python in TS.
- **Consequences.** The Rust API is coarse-grained (one call per op), which also keeps the
  JS↔WASM crossing count low. Rust owns long-lived pools (binaries keyed by SHA-256, flows,
  the hash-consed expression pool); handles stay valid until the core is reset
  (`Runner.invalidate`). Evidence from Rust comes back as data (`{basis, assumes, unchecked,
  incomplete}`) and is merged by the TS engine.

### D4 — Rust crates for the core (proposed; arm64 decoder open)

| Need | Crate | Status |
|---|---|---|
| ELF / Mach-O / PE / fat archives | `object` 0.36 | verified in the probe (ELF) |
| x86-64 decoding, operand info, formatting | `iced-x86` 1.21 (`decoder`, `intel`, `instr_info`) | verified in the probe |
| arm64 decoding with operand details | `yaxpeax-arm` or `disarm64` | **open** — needs a spike against `lift_arm64.py`'s needs (operand access, register lists for vector loads) |
| C++ demangling | `cpp_demangle` | to verify against `c++filt` output on the toy driver |
| zlib / deflate / gzip | `miniz_oxide` (+ gzip header code) | standard |
| lzma / xz | `lzma-rs` | standard; encoding support narrower than Python's |
| bzip2 | pure-Rust decoder (e.g. `bzip2-rs`) | decode only; bz2 *encode* deferred |
| C declarations | `lang-c` (pure Rust C11 parser) or a hand-written declaration parser | **open**; `ctypes_c.py` only needs declarations, typedefs, structs, unions, arrays, pointers, enums |
| plist (binary and XML) | `plist` | Phase 4 |
| SHA-256 | `sha2` | binary identity, layer file names |
| bindings | `wasm-bindgen`, `serde`, `serde-wasm-bindgen` | standard |

Capstone itself can be built for WebAssembly with Emscripten, which would keep `lift_*.py`'s
operand vocabulary. It was not chosen as the default because a C dependency complicates the
`wasm32-unknown-unknown` build and the Rust decoders give typed operands that make the port of
the lifters clearer. If the arm64 spike fails, Capstone-via-Emscripten is the fallback for arm64.

### D5 — z3 is optional (proposed)

- **Context.** z3 is used by `prove.py: z3_equal` (equality of formulas over more than 24 input
  bits) and `satisfiable` (pruning infeasible paths in `explore.py`). z3's official WASM build is
  large (tens of MB) and uses threads, which need cross-origin isolation.
- **Decision.** Phase 4 ports the exhaustive evaluator to Rust (fast enough for 2^24 inputs).
  Without z3, `formula.equals` over wider inputs answers `unknown` with the reason "needs a
  solver", and path pruning keeps every path (so answers can only become less precise, never
  wrong). z3 can be added later as a lazily loaded module.

### D6 — Storage: OPFS for files, a virtual file system for paths (proposed)

The Origin Private File System is the browser's private, per-origin file system. Inside a worker
it offers synchronous access handles, which suits the synchronous door. Layout:

```
/workspaces/<name>.js            /workspaces/.history/<name>.jsonl     /workspaces/.project.json
/layers/<sha256>-<arch>.json     /kept/<script>.json                   /files/<user files>
```

Scripts keep using path strings. `vfs.ts` resolves them:

| Path form | Resolves to |
|---|---|
| `demo:proto`, `demo:libtlv@2.4.1` | bundled `web/public/bundle/demos/…` (fetched once, cached) |
| `ui.fixture('formats/logo.png')` | bundled `web/public/bundle/fixtures/formats/logo.png` |
| `files/<name>` or a bare name | OPFS `/files/<name>` (drag-and-drop, file picker) |
| `mnt/<dir>/…` | a directory granted with the File System Access API (Chromium only) |
| `epson:<Name>` | a user-configured mapping name → file (replaces `--swap`) |

The command line's permissions (`--allow-read`, `--allow-write`, `--allow <ability>`) become
settings: mounts are the read roots, and abilities (`write-db`, …) are toggles in a settings
dialog. Export/import of a whole project as a ZIP gives the "share one file" workflow back.

### D7 — Cancellation and budgets without threads first (proposed)

- **Context.** In Python, a new request bumps `Runner.gen` from another thread while the worker
  thread is evaluating; `engine.check` sees it between two nodes. A Web Worker that is busy in a
  synchronous loop cannot receive messages.
- **Decision.** Phase 1–3: compute tiles one at a time and yield to the event loop between tiles
  (`await` a `MessageChannel` tick), so a new dispatch can bump the generation; cancellation is
  per tile, and the budget (default 1 s) still sends early replies with `loading` tiles that
  arrive later as events. Phase 6: when the page is cross-origin isolated, share an
  `Int32Array` over a `SharedArrayBuffer`; the page writes the newest generation with `Atomics`,
  and both `engine.check` and the QuickJS interrupt handler read it, restoring per-node
  cancellation.
- **Consequences.** Cross-origin isolation needs the headers
  `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` on
  every response; the Vite dev and preview servers can set them, static hosts must be configured.

### D8 — One tab first; several tabs later (proposed)

The original lets several pages share one bench (revisions, `client` ids). Phase 1–5 run one
dedicated worker per tab. Phase 6 can move the worker to a `SharedWorker` (or elect a leader tab
with the Web Locks API and relay through `BroadcastChannel`) to restore shared benches.

### D9 — The agent calls the Messages API from the browser (proposed)

The worker (or the page) uses the TypeScript SDK `@anthropic-ai/sdk` with
`dangerouslyAllowBrowser: true` and a key the user pastes into a settings dialog (kept in memory,
or in `localStorage` only if they opt in). The key is never visible to scripts: QuickJS has no
access to worker globals. The default model should be `claude-opus-5-5` (the original defaulted to
`claude-sonnet-5-5`; keep it selectable). The loop stays a manual tool loop with one tool `eval`
and the same 16-step limit. Messages must append the full `response.content` (thinking blocks
included) back into the conversation. With `claude-opus-5-5`, thinking cannot be disabled and the
effort default is `medium`, so set `output_config.effort` explicitly; forced `tool_choice` is
rejected, so use `auto`; check `stop_reason === 'refusal'` before reading content; and enable the
server-side fallback (`betas: ['server-side-fallback-2026-07-01']`, `fallbacks: 'default'`).
The `mock` provider is kept for tests and offline use. Because the app is frontend only (D12),
there is no proxy: the key stays in the user's browser.

### D10 — The page is React + Redux Toolkit + RTK Query (decided, 2026-12-05)

- **Context.** The original page (`ui/app.js`) keeps everything in one mutable object `S` and
  redraws by hand; its widgets (`ui/widgets.js` plus about 500 lines of renderers in `app.js`)
  draw into a DOM element they are given. This record first proposed keeping that code; the user
  chose React with Redux Toolkit and RTK Query instead.
- **Decision.**
  - RTK Query's cache holds what the worker sent: one `bench` entry per workspace
    (`GET ws/<name>`), plus `info`, `history` and `blame`. Its base query, `workerBaseQuery`,
    calls `client.request()`; `onCacheEntryAdded` folds the worker's `tiles` and `state` events
    into the entry (`web/src/app/benchApi.ts`).
  - `dispatch`, `undo`/`redo`, `restore`, `refresh` and `prefetch` are mutations. Their answers
    are merged into the entry with `updateQueryData` (`acceptInto`, `showInto` and `mergeTiles`
    in `web/src/app/bench.ts`, ports of `app.js: accept/show`).
  - Optimistic updates keep `app.js: rebase()`: the page slice holds the actions the worker has
    not answered yet (`inflight`), and the selector `selectLocal` is the cached state with those
    actions reduced on top (`web/src/app/store.ts`). RTK Query's own patch-and-undo pattern is not
    used, because pending actions must be re-applied, in order, on top of every newer state the
    worker sends.
  - Widgets follow the strangler pattern. The original renderers run unchanged behind
    `web/src/legacy/bridge.ts`, which gives them what `app.js` gave them (`S`, `dispatch`,
    `api`, colors). React mounts them in `TileBody`. Each widget becomes a React component one at
    a time, with the legacy renderer as its reference.
- **Consequences.**
  - Immer's auto-freeze is off (`setAutoFreeze(false)`): the legacy widgets extend tile values in
    place (more log pages, tree children). Turn it back on when the last of those widgets is a
    component.
  - Redux Toolkit's serializability and immutability dev checks are off: tile values are large,
    and walking them on every action is slow.
  - Code that changes the bench goes through `dispatch(sendActions(...))`, never through the
    bridge's `S`, which is read-only for the legacy code's benefit.

### D11 — Script reducers never run as plain worker JavaScript (proposed)

- **Context.** `store.js: reduce` compiles a slice's reducer from its source text with
  `new Function`. `rewrite.js: pure()` checks only *identifiers* against an allowlist; it does not
  look at property names, so `(s, a) => s.constructor.constructor('return this')()` passes and
  reaches the `Function` constructor (tested: `scripts/02-reducer-purity/` reports no problems for
  it). It is a purity check, not a sandbox. In the original, the
  server ran `store.js` inside the `Tools` QuickJS context, so a malicious reducer could not reach
  Python. The page also runs reducers natively, but the original page origin held nothing except
  access to the local server.
- **Decision.** In the worker, run `store.js` (and therefore every script reducer and selector)
  inside a small long-lived QuickJS context, exactly as `bench.py: Tools` does. On the page,
  phase 1 keeps the original behavior (native, for instant optimistic updates), and the app treats
  an imported workspace like code: it asks before opening a workspace it did not create. Phase 6
  either moves page-side reducers into QuickJS as well or tightens `pure()` (refuse `constructor`,
  `__proto__`, `prototype` and computed member access).
- **Consequences.** In the standalone app the page origin holds OPFS data and possibly the agent's
  API key, so an escaping reducer would reach both. Until phase 6, do not keep the key in
  `localStorage` by default (D9 already keeps it in memory unless the user opts in).

### D12 — Frontend only: no backend of any kind (decided, 2026-12-05; amended by D15)

- **Context.** The user asked for the workbench to be entirely frontend. Sections 13–14 already
  move every server role into the browser; this record makes it a rule rather than a default and
  closes the "desktop shell" and "Python companion" questions of Section 22.
- **Decision.** The product is the output of `vite build`: HTML, JavaScript, CSS, `.wasm` and the
  bundled fixtures, served by any static host or `vite preview`. Nothing runs on a server we
  operate. All computation happens in the page, the bench worker, QuickJS-WASM and
  `rewb-core.wasm`; all state lives in OPFS (and IndexedDB for caches). WebAssembly counts as
  frontend: it is a file the browser downloads and runs, like JavaScript.
- **The one outbound call.** The agent (D9) talks to the Anthropic Messages API directly from
  the browser with the user's own key. That is a third-party service, not our backend; with no
  key, the agent is simply unavailable and everything else works. No proxy is planned.
- **What this rules out.** Running gdb (`debug.py`), installing patched binaries and ad-hoc code
  signing, the MCP server, the Binary Ninja backend and any Python "companion". These were
  already dropped in Section 13; D12 means they do not come back through a side door. Patched
  binaries and emitted files are offered as downloads instead (P5); `debug()` runs on an emulator
  (D14).
- **Consequences.** Cross-origin isolation (D7, P6) must come from the static host's headers or a
  service-worker shim; z3, if ever added, is a lazily loaded WASM module (D5); input binaries
  arrive by file picker, drag-and-drop or a granted directory (D6); the golden-file recorder
  (`tools/golden/record.py`) still uses the Python original, but only at development time, and
  is not shipped.
- **Amended (D15, 2026-12-05).** Running real programs (gdb, the vendor's engine as an oracle,
  printing, installing) comes back through one optional local runner. Everything else in this
  record stands, and the app works without the runner.

### D15 — An optional local runner for running programs (decided, 2026-12-05)

- **Context.** The user asked whether the app needs a backend, given the original's dynamic
  features. D12 had dropped everything that starts a native process:
  - live debugging (`debug.py`: gdb MI, lldb), the gdb crash capture (`ninq crash`);
  - the oracle ops that run Epson's own engine binary (`engine.py: oracle.*`, `epson.py`);
  - printing (`printer.py`, `ipptool`), and installing and signing a patched binary
    (`actions.py`).

  A browser cannot start processes. D14's emulator runs `demo:proto` and nothing like a real,
  dynamically linked vendor driver.
- **Decision.** The app stays a static site that works on its own. An optional native helper, the
  **local runner**, runs on the user's machine and does only process work:
  - debug sessions (the `Session` operations of `debug.py`);
  - `oracle.*`, printing, `install`/`sign`.

  The worker routes these ops to the runner when one is paired. Without it they fail with a
  message that names the runner, the way `NotPorted` names a missing op. The runner can wrap the
  original's tested `debug.py` and `epson.py` code.
- **Constraints.**
  - It listens on localhost only, and is paired with a token the user copies into the page.
  - It checks the page's `Origin`, because any website can reach localhost.
  - It runs only what its configuration allows (the original's `allow`/`read`/`write` lists).
- **Alternatives.**
  - Strict D12: loses the observed and tested evidence of real binaries.
  - Emulating real binaries in WebAssembly: an unverified research project.
  - Keeping the Python server: gives up the standalone goal.
- **Consequences.**
  - D14 stays for the demo presets, which must run without a runner.
  - The runner's protocol, pairing and op routing need their own design (a task).
  - No runner code is written yet.

### D13 — Every preset in the first release (decided, 2026-12-05)

- **Context.** Section 20 first ordered the work formats first, binaries second, and deferred the
  debugger presets. The user asked for all presets.
- **Decision.** The first release (the end of P6) opens all 40 presets in
  `tools/ninqlib/presets/` from source, not from recordings, and each one matches its golden
  recording (Section 21.2) apart from the fields that change from run to run. The replay mode of
  P0 stays, as a test fixture and as the fallback while phases land: a preset whose operations
  are not ported yet still opens, from its recording, under the "Replay" banner.
- **Consequences.**
  - `e-debugger` and `e-stream` need a debugger without gdb: D14.
  - `e-crash` reads `crash.ips`, which the original records under gdb when the bench starts. The
    port records it once, at fixture-build time (`tools/golden/prepare.sh`), and ships it as a
    fixture; reading it is `evidence.ips` (P4).
  - `g-patch-verify`: Apply writes the patched copy into the workspace's OPFS folder and offers
    it as a download. `install` and `sign` stay dropped (D12).
  - `h-agent` runs with the mock provider when there is no key, and against the Messages API when
    there is one (D9).
  - The deferred list in Section 20 shrinks to things no preset needs.

### D14 — The debugger presets run on an emulator (proposed; real binaries go to the local runner, D15)

- **Context.** `debug(binary, { stdin }, d => …)` (`debug.py`) starts the program under gdb (lldb
  on macOS) and sets breakpoints from plans: `d.breakAt(calls)` stops at every match of a code
  pattern. Each `d.continue()` returns a stop with `reason`, `pc`, `value(hole)` (a pattern hole,
  read from the argument register the call passes it in), `arg(n)`, `read(address, size)` and
  `frames()`, all with `basis: 'observed'`. `e-debugger` calls it from a script and `e-stream`
  from a feed producer. Both run `demo:proto`, a small dynamically linked x86-64 Linux program,
  with `proto-frames.bin` on stdin. A browser cannot start processes, so gdb is out (D12).
- **Decision (proposed).** Implement a `Session` over an emulator in `rewb-core`. It loads the ELF
  with the P2 loader, maps its segments, builds a stack with `argv`, `envp` and `auxv`, and
  executes x86-64 by evaluating the P3 lifter's IL with concrete values. Calls through PLT stubs
  into libc are answered by stubs written in Rust. `demo:proto` imports only seven functions:
  `__libc_start_main` (calls `main`), `getchar` (reads the stdin bytes), `memcpy`, `printf` and
  `puts` (formatted into a stdout buffer), `__stack_chk_fail`, `__cxa_finalize`. An import with
  no stub stops the run with `reason: 'unsupported'` and the function's name: an honest stop, not
  a wrong answer. The TypeScript side (`debug.ts`) is a port of `Session._step` (`break`,
  `continue`, `regs`, `arg`, `read`, `frames`, `value`), so scripts do not change.
- **Alternatives.** Unicorn compiled to WebAssembly: a complete CPU, but a few megabytes more, and
  it still needs the same loader and libc stubs. A statically linked `demo:proto`: no stubs, but
  the emulator would then have to run glibc's startup code (TLS setup, IRELATIVE relocations,
  system calls). A P3 spike decides; the interpreter over our own IL is preferred because
  `emucheck.rs` (P3) already compares the lifter with Unicorn instruction by instruction.
- **Consequences.** Stops keep `basis: 'observed'` and add `runtime: 'emulator'`, so a reason text
  can say how the run was observed. The golden recordings of `e-debugger` and `e-stream` (made
  under gdb) are the test: same stops, same `pc` (as static addresses), `cmd`, `n` and `payload`.
  The work lands in P3, after the lifter.

## 17. Interfaces

### 17.1 Page ⇄ worker protocol

```ts
// page → worker
type Request = {
  id: number; method: 'GET' | 'POST' | 'PUT'; path: string
  query?: Record<string, string>; body?: unknown
}
// worker → page
type Response =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; status: 400 | 404 | 500; error: string }
type Event = {
  event: {
    seq: number; time: number
    type: 'tiles' | 'state' | 'workspaces' | 'applied' | 'eval' | 'agent'
    [k: string]: unknown
  }
}
```

`client.ts` (sketch):

```ts
export function createClient(worker: Worker) {
  let next = 1
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  const listeners = new Set<(e: Event['event']) => void>()
  worker.onmessage = ({ data }) => {
    if ('event' in data) { listeners.forEach(l => l(data.event)); return }
    const p = pending.get(data.id); pending.delete(data.id)
    data.ok ? p!.resolve(data.value) : p!.reject(new Error(data.error))
  }
  return {
    request(method: string, path: string, body?: unknown) {
      const [p, q] = path.split('?')
      const query = Object.fromEntries(new URLSearchParams(q || ''))
      return new Promise((resolve, reject) => {
        const id = next++
        pending.set(id, { resolve, reject })
        worker.postMessage({ id, method, path: p, query, body })
      })
    },
    onEvent(fn: (e: Event['event']) => void) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }
}
```

In `app.js`, `api(method, path, body)` becomes `client.request(method, path, body)`; `poll()`
becomes `client.onEvent(handleEvent)` where `handleEvent` is the body of the old poll loop.

### 17.2 Router (worker)

`router.ts` mirrors `server.py: Handler.api` one route at a time (Appendix B is the checklist):

```ts
export async function route(app: App, r: Request): Promise<unknown> {
  const parts = r.path.split('/').filter(Boolean)         // ['ws', 'demo', 'dispatch']
  const body = (r.body ?? {}) as any
  if (eq(parts, ['info'])) return {
    workspaces: await app.workspaces.list(), presets: presets(), seq: app.seq,
    agent: app.agent.describe(), config: app.config,
  }
  if (parts[0] === 'ws' && parts.length >= 2) {
    const name = parts[1], rest = parts.slice(2)
    if (!rest.length && r.method === 'GET') return app.run(name, { force: r.query?.force === '1' })
    if (eq(rest, ['dispatch'])) return app.dispatch(name, body.actions,
      { by: body.by ?? 'person', client: body.client, why: body.why })
    // … one branch per route in Appendix B
  }
  throw new BinqError(`No API ${r.method} /${parts.join('/')}`)
}
```

Return values must be the same JSON the Python server returns (after `wire()`), so that the
golden files from the Python version can be compared directly (Section 21).

### 17.3 Host (worker, QuickJS)

```ts
// sketch: check the quickjs-emscripten names against the installed version
import { newQuickJSWASMModule } from 'quickjs-emscripten'

export class Host {
  // do_* handlers from binqlib/host.py, ninqlib/host.py and bench.py: BenchHost
  handlers: Record<string, (r: any) => unknown>
  constructor(public engine: Engine, public vfs: Vfs, public ctx: RunContext) {}

  door(text: string): string {
    try {
      const r = JSON.parse(text)
      const h = this.handlers[r.do]
      if (!h) throw new BinqError(`ninq has no request '${r.do}'`)
      return JSON.stringify({ ok: true, value: big(h(r)) })
    } catch (e) {
      return JSON.stringify(e instanceof BinqError
        ? { ok: false, error: e.message, hint: e.hint }
        : { ok: false, error: `ninq problem: ${e}` })
    }
  }

  // like NinqHost.execute: returns null, or a message for the person
  execute(source: string, name: string): string | null {
    const rt = QJS.newRuntime()
    rt.setMemoryLimit(256 << 20)
    rt.setMaxStackSize(8 << 20)
    rt.setInterruptHandler(() => this.ctx.cancelled())          // D7
    const vm = rt.newContext()
    const door = vm.newFunction('__host', h => vm.newString(this.door(vm.getString(h))))
    vm.setProp(vm.global, '__host', door)
    for (const lib of [PRELUDE, ACORN, REWRITE, NINQ, FMT, FMT_FORMATS, FMT_TOOLS, UI])
      vm.unwrapResult(vm.evalCode(lib)).dispose()
    // then: rewrite the source, pad it with OFFSET newlines, evalCode,
    // rt.executePendingJobs() until settled, read __done / __error / __stack
  }
}
```

Handlers are grouped by origin (Appendix C): binq's (`run`, `report`, `log`, `param`, `require`,
`write`, `session`, `fingerprint`), ninq's (`ui_*`, `fmt_*`, `types_declare`, `fragment_extra`,
`previous`, `edit_*`, `ws`), the bench's (`wss`, `apply_now`, `eval_result`, `ui_tile_value`,
`ui_emit`), and the debugger's (`debug_start`, `debug`), answered by `debug.ts` over the Rust
emulator (D14).

Beside the host's context there is a second, small, long-lived QuickJS context: `tools.ts`
(`Tools`, reached through `tools()`). It loads acorn, `rewrite.js`, `store.js` and `shapes.js`
(`TOOL_LIBS` in `sources.ts`), as `bench.py: Tools` did, and every `reduce`, `diff`, `touches`,
`normalize`, `readState` and `shapes` call of `app.ts` and `runner.ts` goes through it, one JSON
call each. This is where a script's reducers run (D11).

### 17.4 Engine (worker, TypeScript)

```ts
type Arg =
  | { k: 'lit'; v: unknown } | { k: 'ref'; id: number }
  | { k: 'arr'; v: Arg[] }   | { k: 'obj'; v: Record<string, Arg> }
  | { k: 'pattern'; v: unknown }
  | { k: 'lambda'; id: number; body: Arg } | { k: 'live'; id: number }
type Plan = { nodes: { op: string; kind?: string; args: Record<string, Arg> }[]; root: Arg }

export class Evidence {
  files: Record<string, { sha256: string }> = {}
  assumptions: Record<string, string> = {}
  unchecked: Record<string, string> = {}
  warnings: string[] = []
  basis: Basis = 'static'
  volatile = false
  merge(o: Evidence) { /* as engine.py: Evidence.merge — the weakest basis wins */ }
}

type OpFn = (g: Engine, a: Record<string, Arg>) => Value
export const OPS: Record<string, OpFn> = {}
export const op = (name: string, fn: OpFn) => { OPS[name] = fn }

export class Engine {
  memo = new Map<string, { value: Value; evidence: Evidence }>()
  run(plan: Plan): [unknown, Evidence] { /* nodes, keys, stack = [new Evidence()]; value(root) */ }
  node(i: number): Value { /* Section 5.3, line for line */ }
  value(a: Arg): Value { /* lit ($big → bigint, $bytes → Uint8Array), ref, arr, obj, pattern */ }
  apply(fn: Arg, item: Value): Value { /* live → host.callLive; lambda → bound */ }
  // sha256 of canonical JSON [op, argKeys]. crypto.subtle is async, so use a
  // synchronous sha256 (a small JS implementation, or the Rust core's).
  key(i: number): string | null { /* … */ }
}
```

Value types in TS: plain JSON values, `bigint`, `Uint8Array`, and small classes that wrap Rust
handles: `FnRef { bin: number; address: bigint }`, `Hit { h: number }`, `CV { e: number }`,
`Unknown { why: string }`, `FileRef { file: number }`. **Addresses are `bigint` inside the
engine and hex strings (`"0x1330"`) in results**, as the Python output already prints them; a
JavaScript `number` cannot hold every 64-bit address.

An analysis op is a thin wrapper:

```ts
op('fn.calls', (g, a) => {
  const fn = g.value(a.of) as FnRef, p = g.value(a.pattern)
  // returns { hits: [{ h, json }], evidence: { basis, assumes, unchecked, incomplete } }
  const r = core.fn_calls(fn.bin, fn.address, p ? JSON.stringify(p) : undefined)
  g.rely(r.evidence)
  return r.hits.map(x => new Hit(x.h, x.json))
})
```

**While the phases land: `NotPorted` and replay.** An op the worker does not have yet throws
`NotPorted` (`web/src/worker/engine.ts`; `Engine.node` also records the op in `engine.missing`).
So does a door handler that needs a later phase, and a read of a file of the machine the
recordings were made on (`file:/bin/ls`, `host.ts: machine()`). It is not an error and not the
script's fault. After the run, `App.fallback` (`web/src/worker/app.ts`) replaces the bench's
`Runner` with a `ReplayRunner` over its recording (`golden/ws/<name>.json`), if the script's body
still equals the recorded one. The bench then opens from the recording, with the state as it is
now, under the page's Replay banner, and `bench.replay.missing` (`app.replays`) names the ops.

### 17.5 Rust core API (wasm-bindgen)

One exported object; every method takes and returns plain data or integer handles. Sketch:

```rust
// signatures only: bodies, error types and the JSON shapes are to be designed in P2
#[wasm_bindgen]
pub struct Core {
    files: Vec<File>,
    binaries: Vec<Binary>,
    flows: FlowCache,
    pool: ExprPool,          // hash-consed expressions, like values.py: _pool
}

#[wasm_bindgen]
impl Core {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Core;

    // loading (macho.py / elf.py)
    pub fn open(&mut self, name: &str, bytes: &[u8]) -> Result<JsValue, JsError>;
                                                   // {file, sha256, format, archs}
    pub fn arch(&mut self, file: u32, arch: Option<String>) -> Result<u32, JsError>;
                                                   // a Binary handle
    pub fn info(&self, bin: u32) -> JsValue;       // arch, entry, sizes, has symbols
    pub fn sections(&self, bin: u32) -> JsValue;   // with entropy (ops_ui.py)
    pub fn read(&self, bin: u32, address: u64, size: u32) -> Result<Vec<u8>, JsError>;
    pub fn functions(&self, bin: u32, pattern: Option<String>) -> JsValue;
                                                   // [{name, address, size}]
    pub fn symbols(&self, bin: u32, glob: Option<String>) -> JsValue;
    pub fn imports(&self, bin: u32) -> JsValue;
    pub fn exports(&self, bin: u32) -> JsValue;
    pub fn strings(&self, bin: u32, min_len: u32) -> JsValue;
    pub fn string_at(&self, bin: u32, address: u64) -> Option<String>;

    // whole binary (index.py)
    pub fn calls(&mut self, bin: u32) -> JsValue;
    pub fn refs(&mut self, bin: u32, address: u64) -> JsValue;
    pub fn callers(&mut self, bin: u32, name_or_addr: &str) -> JsValue;
    pub fn callees(&mut self, bin: u32, address: u64) -> JsValue;

    // one function (flow.py, listing.py, ops_ui.py)
    pub fn flow(&mut self, bin: u32, address: u64) -> Result<JsValue, JsError>;
                                                   // {flow, blocks, incomplete, evidence}
    pub fn listing(&mut self, bin: u32, address: u64, level: &str, names: JsValue)
        -> Result<JsValue, JsError>;
    pub fn cfg(&mut self, bin: u32, address: u64) -> Result<JsValue, JsError>;
    pub fn fn_calls(&mut self, bin: u32, address: u64, pattern: Option<String>)
        -> Result<JsValue, JsError>;
    pub fn fn_find(&mut self, bin: u32, address: u64, pattern: &str) -> Result<JsValue, JsError>;
    pub fn summarize(&mut self, bin: u32, address: u64, spec: &str) -> Result<JsValue, JsError>;

    // expressions and proofs (values.py, prove.py)
    pub fn expr_text(&self, e: u32) -> String;
    pub fn expr_const(&self, e: u32) -> JsValue;
    pub fn prove_equal(&mut self, a: u32, b: u32, opts: &str) -> JsValue;
                                                   // {answer, basis, how} or {unknown: why}
    // types, codecs, patches
    pub fn types_declare(&mut self, c_source: &str) -> Result<JsValue, JsError>;
    pub fn codec(&self, name: &str, mode: &str, data: &[u8], opts: &str)
        -> Result<Vec<u8>, JsError>;
    pub fn patch(&self, bin: u32, address: u64, kind: &str, opts: &str)
        -> Result<Vec<u8>, JsError>;
    pub fn reset(&mut self);
}
```

Every analysis result that Python wraps in `g.rely(…)` carries an `evidence` object
`{ basis, assumes: ['A1', …], unchecked: {…}, incomplete: […] }`. Error messages and hints must
keep the Python wording (they are part of the user experience and of the golden outputs).

### 17.6 Virtual file system

```ts
interface Vfs {
  resolve(path: string): VPath            // demo:, fixture, files/, mnt/, epson:
  read(path: VPath, from?: number, size?: number): Uint8Array
                                          // synchronous: OPFS sync handles, preloaded bundle
  stat(path: VPath): { size: number; mtime: number }
  glob(pattern: string): VPath[]          // at most 10,000
  write(path: VPath, data: Uint8Array | string): void   // only inside allowed roots
  canRead(path: VPath): boolean
  canWrite(path: VPath): boolean
}
```

The door is synchronous, but `fetch` of a bundled file is not. `vfs.ts` therefore preloads what a
run may need: bundled demos and fixtures are fetched into memory when the app starts (they are
small), and user files are already in OPFS, which has synchronous handles in workers.

The bundle is **one** asset, `bundle.pack`. The Vite plugin `bundlePack()` (`web/vite.config.ts`)
concatenates the files of `golden/bundle/files.json` in that order: it serves the result in dev
and emits it at build. `bundle.ts: mountBrowser()` fetches it once and slices it by the sizes in
`files.json` into `/ninq-state/…`. One URL per file failed twice:
- imported with `?url`, the dev server parsed extensionless binaries (`proto-stripped`) as
  JavaScript modules;
- served from a public folder, `changelog.gz` came back with `Content-Encoding: gzip`, so the
  browser unpacked it, and the size check failed.

## 18. Key flows

### 18.1 Opening a bench

```
page ── request GET ws/nav ──▶ worker router → app.run('nav')
  app:    read OPFS /workspaces/nav.js
  runner: run(source, overlay, budget, gen)
          tools.readState(source)                  acorn finds ui.bench(...).state({...})
          host.execute(rewrite(source))            QuickJS; ui.bench → door ui_bench
          for each tile: build (builders), then evaluate
            plan → engine.run(plan)                TypeScript
                     bin.open → core.open(bytes)   Rust; bytes from vfs
                     fn.il    → core.listing(bin, address, 'hlil')
          budget spent? → the rest are 'loading'; a 'tiles' job is queued
page ◀── response {title, state, tiles, reads, binds, pending, …}   (wire-trimmed)
page:   draws tiles
page ◀── event {type: 'tiles', tiles}   the job finishes pending tiles, yielding between them
```

### 18.2 Moving the cursor

```
page: click 'crc16' in call graph
  fire → dispatch([{type:'nav/goto', fn:'crc16'}])
  S.local = Store.reduce(...); changed = ['nav.fn', 'nav.address', 'nav.back']; paint()
  request POST ws/nav/dispatch
worker: app.dispatch
  effects (ui.effect) run first, in QuickJS, may return more actions
  state' = reduce(...)                       in the QuickJS tools context (D11)
  write .state({...}) into /workspaces/nav.js; history.record('do', …); rev++
  touches(changed, scriptReads)?  no
  builders reading nav.fn?        code, asm, flow → runner.refresh(dirty) (yielding per tile)
  response {state, rev, tiles: {code, asm, flow}, rerun: 'tiles', rebuilt: [...]}
page: accept(out) → merge tiles by hash → rebase() in-flight actions → paint()
```

In the port, every page-side change goes through one path, from a legacy widget or a React control
alike:
- `bridge.ts: dispatch` → `actions.ts: sendActions` reduces the actions over `selectLocal`, pushes
  them into `page.inflight`, and sends them with the RTK Query `dispatch` mutation;
- the answer comes back through `acceptAnswer` → `acceptInto` → `mergeTiles`;
- `TileBody` redraws a tile whose `drawKey` (its hash) changed.

Nothing writes the bench state directly.

A parameter takes the same path. For example, `params/set` on `firmware`'s `address`:
- the script's top level declares the parameter (`fmt_param`) but does not read its value, so
  `touches(changed, scriptReads)` is empty and the script does not run again;
- the builder `bytes` read `params.address` (through `at.value`), so it alone is rebuilt;
- the answer is `rerun: 'tiles'`, `rebuilt: ['bytes']`, asserted in `web/src/test/live.test.ts`.

### 18.3 Dropping a file

```
page: drop logo.png on the window → request POST files {name, bytes}  (ArrayBuffer, transferred)
worker: vfs.write('/files/logo.png')
        for each runner whose tiles read it: dispatch files/changed (by 'watcher')
        → the tiles that read the file are worked out again (as App.after_apply does)
```

### 18.4 The agent

```
page: send "which functions write CopyMode?" → request POST agent {message, workspace, mode}
worker agent.ts: loop ≤ 16 steps:
   messages.create({model, system: agent.md, tools: [eval], messages})
   for each tool_use eval(code): runner.eval(source, code) → result (≤ 12,000 chars) → tool_result
   events {type: 'agent', entry} to the page; workspace changes flow as normal 'state' events
```

## 19. Repository layout and build

Today (end of P0), with what later phases add in parentheses:

```
2026-12-05--re-workbench/
  imports/epson-driver-2026-12-05/   the Python original, read-only: source of store.js,
                                     shapes.js, widgets.js, app.css; runs for the recordings
  golden/                            recordings of the original: info.json, ws/<name>.json
  (crates/rewb-core, crates/rewb-wasm)   Rust core and its wasm-bindgen facade (P1+)
  web/
    package.json vite.config.ts tsconfig.json index.html README.md
    scripts/extract-legacy.mjs       app.js renderers -> src/legacy/coreWidgets.js
    src/main.tsx                     React root; window.__rewb for tests
    src/app/     client.ts benchApi.ts bench.ts pageSlice.ts store.ts actions.ts
    src/ui/      App.tsx Dock.tsx TileBody.tsx Footer.tsx Menus.tsx Swatches.tsx
                 PresetsDialog.tsx
    src/legacy/  bridge.ts coreWidgets.js (generated)
    src/shared/  ninq.ts (typed wrapper over @ninq/js/store.js and shapes.js)
    src/worker/  bench.worker.ts protocol.ts router.ts app.ts history.ts wire.ts
                 (bench.ts workspaces.ts tools.ts host.ts debug.ts engine/ vfs.ts
                  opfs.ts layer.ts agent.ts)
    src/test/    vitest: wire, app, bench
    (src/qjs/)   prelude.js ninq.js ui.js fmt*.js rewrite.js acorn.js, imported ?raw
    (public/bundle/)   demos and fixtures from build/ninq-state
  tools/golden/
    prepare.sh          fresh clone -> Python env, fixtures, recordings
    record.py           runs the original's App in-process and writes golden/
    afpacket_shim.py    packet capture without root (dumpcap) for the capture fixtures
  build/                (ignored) the original's state folder, toy driver, logs
  ttmp/                 tickets
```

```

Build pipeline:

```sh
cargo build -p rewb-wasm --release --target wasm32-unknown-unknown
wasm-bindgen --target web --out-dir web/src/wasm \
  target/wasm32-unknown-unknown/release/rewb_wasm.wasm
tools/golden/prepare.sh                     # demos, fixtures and recordings (Python original)
pnpm -C web build                           # vite build → web/dist (static)
pnpm -C web preview                         # serves dist with COOP/COEP headers
```

`vite.config.ts` (sketch):

```ts
import { defineConfig } from 'vite'
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}
export default defineConfig({
  // module worker, created with
  //   new Worker(new URL('./worker/bench.worker.ts', import.meta.url), { type: 'module' })
  worker: { format: 'es' },
  server: { headers: isolation },                // D7: SharedArrayBuffer for cancellation
  preview: { headers: isolation },
  optimizeDeps: { exclude: ['quickjs-emscripten'] },   // let it load its .wasm by URL
  build: { target: 'es2022' },                   // BigInt, top-level await
  assetsInclude: ['**/*.wasm'],
})
```

The wasm-bindgen `--target web` output exports an `init(url)` function; the worker calls
`await init(new URL('../wasm/rewb_wasm_bg.wasm', import.meta.url))` before serving requests.

---

# Part III — Doing the work

## 20. Implementation phases

Each phase ends with something a person can open in a browser. Estimates are rough
person-weeks for one engineer who has read this guide.

### P0 — Skeleton and replay (done, 2026-12-05)

- `web/` with Vite, React and Redux Toolkit/RTK Query (D10). The bench worker (`router.ts`,
  `app.ts`, `history.ts`, `wire.ts`) answers the original's routes over `postMessage`.
- Runs are **replayed** from recordings of the Python original (`golden/ws/*.json`, Section
  21.2). Everything after a run is real: reducers and layout normalization (`store.js`, on the
  page and in the worker), history with undo, redo, restore and blame, paged tile queries
  (`shapes.js`), events.
- `tools/golden/prepare.sh` builds the demos and fixtures and records all 40 presets.
- **Exit (met).** All 40 presets open in the browser and all 243 tiles draw (37 widget kinds)
  without an error. Selecting, undo and redo, the four menus, closing and reopening a tile,
  resizing with a gutter and docking a tab by dragging were checked in Chromium with Playwright.
  `pnpm -C web test`: 92 tests at the end of P0 (run it for today's number; wire() gives what `server.py: wire()` gave for every recording;
  App dispatch, undo, redo, restore, blame and paged queries; the cache helpers; a dispatch that
  changes nothing answers as the original's does).
- **Known limit of replay.** When a change reaches something the script read, the tiles are not
  computed again; the status line says "replay: not recomputed".
- **Moved to P1:** the `rewb-wasm` hello-world crate.

### P1 — Worker server, QuickJS host, `ninq/fmt` (2–3 weeks; first part done, 2026-12-05)

- `app.ts`, `router.ts`, `history.ts`, `bench.ts`, `workspaces.ts`, `tools.ts`: the store logic,
  runs, dispatch, refresh, undo/redo, revisions, events, budgets with per-tile yielding.
- `host.ts` with QuickJS-WASM; door handlers for `ui_*`, `fmt_*`, `param`, `report`, `log`,
  `require` (workspace-relative modules from OPFS), `eval_result`, `ws`, `wss`.
- `vfs.ts`, `opfs.ts`; presets copied from `tools/ninqlib/presets/`.
- Rust: `codec()` (zlib/deflate/gzip, lzma/xz, bzip2 decode); the `rewb-wasm` crate loaded by
  the worker (moved from P0).
- **Exit:** the ten presets that need only `ninq/fmt` run from source and match golden output:
  `i-capture`, `i-dsp`, `i-escpr`, `i-files` (it reads `demo:proto` through the JavaScript `elf`
  grammar, not the Rust loader), `i-firmware`, `i-scan`, `i-unknown`, `j-layout`, `j-state`,
  `j-traffic`. The store tests pass.
- **Status (2026-12-05, commit 52cef3a).** Done: `app.ts` (server.py App: runs, dispatch with
  effects, undo/redo/restore, `.state({...})` written back, memory slices, shared slices,
  revisions, events, the job queue with one tile per macrotask), `runner.ts` (bench.py Runner:
  builders built alone with their reads, refresh, `s.tiles`, tile hashes), `host.ts` (the door:
  `ui_*`, `fmt_read/glob/codec/param`, `param`, `log`, `report`, `require` from in-memory
  workspace libraries), `qjs.ts`, `tools.ts`, `vfs.ts` (in memory), `codec.ts` (zlib, deflate,
  gzip with pako), `workspaces.ts`, script editing and new workspaces on the page.
  **Exit, as measured:** nine of the ten presets run from source and match the recordings tile
  for tile, hash included (`web/src/test/live.test.ts`). `j-layout` reads `/bin/ls`, a file of
  the machine the recordings were made on; the browser has no copy, so it is replayed (any read
  below `/usr/bin`, `/usr/lib`, `/lib`, `/bin`… that the bundle lacks does this). Every other
  preset is replayed because its tiles need engine ops; the bench says which (`replay.missing`).
- **Two things the comparison taught.** The original hashes tile values that contain its real
  state path, which the recorder rewrote to `<state>`: such tiles are hashed again in the test
  with `/ninq-state`. And `ui.check()` verdicts carry the check's duration (`ms`), 0 unless the
  machine is busy, in the original too: the test compares them without it.
- **Done since:** the `rewb-wasm` crate (`rust/rewb-wasm`, a wasm32 module with a C ABI, loaded
  by `rewb.ts`). It decodes lzma/xz and bz2 and encodes bz2 as CPython does, tested against 38
  vectors recorded from the original (`golden/codec.json`); encoding .xz/.lzma stays unavailable,
  because other bytes than liblzma's would not be the original's. Also done: `eval()`
  (`Runner.eval`, `App.eval`, `POST ws/<name>/eval`), ported by a cosplay agent and checked
  against 15 answers recorded from the original (reference doc 01). On a replayed bench, eval
  answers with the original's `note` branch, because the script cannot run live yet.
- **Left for the rest of P1:** OPFS persistence (`opfs.ts`), producers (`ui.producer` feeds),
  `workspace.*` inside eval (`ws`, `wss`, `POST /state`), dispatch sequences recorded from the
  original (task vd3r).

### P2 — Loader, disassembly, whole-binary questions (3 weeks)

- Rust `loader`: ELF (with PLT/GOT naming as `elf.py: stubs()`/`pointer_imports()`, discovered
  functions for stripped files, `main_address`), Mach-O (fat, chained fixups ported from
  `chained.py`, function starts), demangling, strings.
- `disasm` (iced-x86; arm64 spike → choice), `index` (calls, tail calls, import calls, refs),
  `listing('asm')`, `cfg`, sections with entropy, `read`.
- TS ops: `bin.*` (open, arch, info, fn, fns, at, has, symbols, imports, exports, strings,
  sections, bytes, stringRefs, importCalls), `bin.calls`, `bin.refs`, `fn.callers`,
  `fn.callees`, `graph.*`, `fn.il('asm')`, `fn.cfg`, `files.*`.
- **Exit:** `b-callgraph` and `c-sections` match golden output; in the other `a-`–`d-` presets,
  every tile that uses only call graphs, callers/callees, `asm` listings, `cfg`, sections, bytes,
  string refs or import calls matches. (Found with a grep of the presets for the methods they call.)

### P3 — Lifting and flow (4–6 weeks; the hardest phase)

- Rust `expr` (hash-consed pool, `make`, `fold`, `text`), `state`, `lift_x86`, `lift_arm64`,
  `flow` (blocks, phis, events, incomplete), `listing` llil/mlil/hlil with layer names,
  `matcher` (code patterns), `explore`, `callee`.
- TS ops: `fn.info`, `fn.strings`, `fn.calls`, `fn.find`, `fn.never*`, `fn.always`,
  `fn.branches`, `fn.steps`, `match.*`, `value.*`, `fn.summarize`, `summary.*` (without z3).
- Native test `emucheck.rs` with the `unicorn-engine` crate, re-creating
  `binqlib/emucheck.py`'s instruction-by-instruction comparison.
- The emulator and `debug.ts` (D14), after a spike that settles interpreter versus Unicorn.
- **Exit:** examples 01–09 and 14 produce the captured outputs in their comments (Section 21.1);
  `b-il-levels`, `b-navigate`, `b-side-by-side`, `i-describe` and `i-frames` (both show `hlil`
  listings of demo programs next to a grammar) match golden output; `e-debugger` and `e-stream`
  give the same stops as their recordings.

### P4 — Types, proofs, layers, comparisons, projects (3 weeks)

- Rust `ctypes` (declarations, LP64 layout), `prove` (exhaustive), plist reader.
- TS: `types.*`, `data.*`, `layer.ts` + annotations (`annotate`, `layer.list`), `bin.compare`,
  `project.*`, `doc.*`, `crash.open` for uploaded `.ips` files, `formula.*`.
- **Exit:** examples 10, 11, 13, 15, 16, 19 and presets `d-*`, `f-*`, `g-annotations` match.

### P5 — Agent, actions, proposals (2 weeks)

- `agent.ts` (SDK in the browser, mock provider), proposal branches, `emit.*` as downloads,
  `patch(...)` producing a downloadable patched copy, the settings dialog (key, abilities, mounts).
- **Exit:** `h-agent` with the mock provider; tests from `test_ninq_bench.py` for proposals and
  agent eval pass against the port.

### P6 — Packaging and polish (1–2 weeks)

- SharedArrayBuffer cancellation (D7), ArrayBuffer byte transfer for `fmt_read`, optional
  IndexedDB answer cache, project export/import as ZIP, multi-tab (D8), performance budgets, a
  `vite build` artifact with deployment notes for the headers.
- **Exit:** a static `dist/` that runs all 40 presets from source (D13); documented hosting.

Deferred (not in this ticket, and not needed by any preset): `install`, `sign`, the `ninq crash`
command (its recording runs at fixture-build time instead), MCP, the Binary Ninja backend, oracle
ops. z3 is optional (D5).

## 21. Testing and conformance

The original is well tested (245 Python test functions, some parametrized over every preset)
and its examples carry captured outputs. The port should
be checked **against the original**, not against expectations re-derived by hand.

`cd web && npx vitest run` (`pnpm test`) runs the port's whole suite in about 15 seconds, and
`npx tsc -b` type-checks the page and the worker. `cd rust/rewb-wasm && cargo test` runs the Rust
module's tests. The count grows with every phase: run it rather than trust a number written here.

### 21.1 Examples as golden tests

`tools/ninqlib/examples/*.js` contain their expected output in a trailing comment
(`/* Output of \`ninq run …\` … */`) including the evidence line. A Node test runner
(`vitest`) can load the worker's engine + host + Rust core in Node (no page needed), run each
example against the same fixtures, and compare the JSON.

### 21.2 Recorded bench runs

`tools/golden/record.py` runs the original's `ninqlib.server.App` in-process (no HTTP), with the
same configuration as `ninq ui --toy --seed all`: demos and the toy driver built, fixtures
written, one workspace per preset, no time budget. For every workspace it calls `App.run` and
writes `golden/ws/<name>.json`:

```json
{ "name": "first-bench", "ms": 49,
  "full": { "...": "the run as App.run returns it, values not cut (Runner.last)" },
  "wire": { "...": "what server.py sends the page: server.py wire(full)" },
  "docs": [], "blame": {}, "history": [] }
```

plus `golden/info.json` (workspaces and presets, as `GET info`). Paths are written as `<state>`,
`<original>` and `<repo>`. Keys keep their original order: tile order is the script's, and
`store.js: diff` compares JSON text.

A tile's hash is the first 16 hex characters of the SHA-1 of the Python-formatted JSON of
`[kind, opts, value, error, context, evidence]` (`runner.ts: evaluate`, `pyjson.ts`). A recorded
hash differs from the worker's in two cases, so the conformance test hashes such tiles again:
- a value names the state folder (the original hashed its real path; the recorder wrote
  `<state>`; the worker's path is `/ninq-state`);
- a `ui.check()` verdict carries a non-zero `ms`, how long the check took.

`tools/golden/prepare.sh` does everything from a fresh
clone: a Python 3.12 environment with the analysis group (`uv sync --frozen`: a plain sync
rewrites the import's `uv.lock`, and `imports/` is read-only; `pycparser`, which the lock
predates, is installed on its own), a `gcc` shim when `clang++`
cannot link `libstdc++`, the three fixtures the original generates but does not keep (two packet
captures, made without root by `afpacket_shim.py`; an ESC/P-R job from example 24), then the
recording (about 40 seconds).

What varies between two recordings, and so is ignored when comparing: `ms`, the toy build's
hash directory (`<state>/toy/<hash>/`), client ports in packet captures and what depends on them
(checksums, the DSP session's values).

The port's tests use the recordings in two ways: `wire.test.ts` checks the TypeScript `wire()`
against `wire` for every recording, and from P1 on each preset that runs from source is compared
with `full`. Dispatch sequences (cursor moves, selections, undo) are not recorded yet: today the
tests run them against the port and compare with values derived from the recordings; recording
them from the original is a P1 task.

### 21.3 Shared-code tests

`store.js` and `shapes.js` are the same files in both versions; the store tests in
`tests/test_ninq_bench.py` (`test_nav_moves_and_jumps`, `test_diff_and_touches`,
`test_slice_reducers_run_from_their_source`, `test_normalize_*`, `test_dock_*`) can be translated
to vitest one-to-one.

### 21.4 Rust tests

- Loader: compare sections, symbols, imports with `readelf`/`nm`/`objdump` output on the bundled
  demos and on `/bin/ls` (as `tests/test_ninq_widgets.py` does for the widgets).
- Disassembly: `objdump -d -M intel` text equality per instruction (normalized).
- Lifters: `emucheck.rs` (unicorn) as in P3; the Python version reported 20,423 exact runs, 0 wrong.
- Expressions: random-number tests that every simplification holds (`values.py`'s header asks
  for this).
- Codecs: round trips and known vectors; `fmt`'s CRC catalogue already checks itself.

### 21.5 Page tests

Playwright drives `vite preview`: open each preset, click a call-graph node, check that the right
tiles changed (the Python suite's `test_browser_cursor_keys_calls_and_dock` is the model).

## 22. Risks and open questions

**Risks**

- **Lifter fidelity.** The Python lifters were validated by emulation; a Rust port can silently
  differ. Mitigation: port `emucheck` first in P3 and run it on every change.
- **arm64 decoder.** No crate has been tested against `lift_arm64.py`'s needs. Mitigation: a P2
  spike; Capstone via Emscripten as fallback.
- **Answers without z3.** Some `proved` answers will become `unknown`. This is visible to users;
  the reason text must say why.
- **Large inputs.** WASM32 memory is at most 4 GiB and copies through the door are base64 today.
  Epson-sized binaries (tens of MB) should be fine for the Rust core; `fmt_read` of large files
  needs the P6 byte-transfer change.
- **Cross-origin isolation.** Without the two headers, cancellation stays per tile. Some static
  hosts (e.g. GitHub Pages) cannot set headers; a service-worker shim can add them, at the cost of
  a reload on first visit.
- **QuickJS-WASM speed.** Scripts mostly build plans, so this should be acceptable; `fmt` decoding
  of big files runs inside QuickJS and will be slower than in the Python process's QuickJS only by
  the WASM factor. Measure in P1.
- **Security.** The API key must never be reachable from QuickJS; agent-written code runs only in
  QuickJS. Script reducers are code too (D11): in the worker they must run in QuickJS. A
  Content-Security-Policy without `unsafe-eval` is not possible for the page while `store.js`
  compiles reducers with `new Function` there (it does today); keep that in mind for hosting
  policies.

- **Emulated runs.** The debugger presets (D14) depend on the libc stubs being faithful enough
  for `demo:proto`. A program outside the bundle may call something without a stub; it then stops
  with `unsupported` rather than giving a wrong answer.

**Answered** (all on 2026-12-05)

- *Static website, desktop app, or a Python companion?* Frontend only: a static site with no
  backend and no companion (D12). A desktop shell is not planned.
- *Which presets are must-haves for a first release?* All 40 (D13).
- *Keep the vanilla-JS page, or move to a framework?* React with Redux Toolkit and RTK Query
  (D10).

No open question blocks P1.

---

# Appendices

## Appendix A — File reference

Python original, by role (all under `tools/`):

| File | Role |
|---|---|
| `ninq.py` | CLI: `run`, `live`, `watch`, `serve`, `ui`, `toy`, `layer`, `crash`, `params`, `rollback` |
| `ninqlib/server.py` | HTTP server, `App`, `History`, routes, `wire()` trimming |
| `ninqlib/bench.py` | `Tools` (acorn/store/shapes context), state read/write into scripts, `Workspaces`, `BenchHost`, `Runner` |
| `ninqlib/host.py` | `NinqHost`: QuickJS context with ninq's libraries, `fmt_*`/`ui_*` doors, abilities, kept answers, edit/debug sessions |
| `ninqlib/agent.py` | sidebar agent (anthropic, mock) |
| `ninqlib/ops.py` | params, value logic, whole-binary calls/refs, callgraph, `fn.never`, `fn.il`, annotations, `requires`, `explain` |
| `ninqlib/ops_types.py` | `types.get`, `data.as`, `types.refs` |
| `ninqlib/ops_evidence.py` | crash reports, frames, `value.origin`, `value.canBe`, `bin.compare`, projects |
| `ninqlib/ops_actions.py`, `actions.py` | emit, patch, install, ask, experiment; edit sessions |
| `ninqlib/ops_ui.py` | sections/entropy, bytes, cfg, string/import tables, files, `types.decode` |
| `ninqlib/index.py`, `listing.py` | xref index; four listing levels |
| `ninqlib/ctypes_c.py` | C declarations, LP64 layouts |
| `ninqlib/layer.py`, `project.py`, `debug.py`, `mcp.py`, `binja.py` | annotations; projects; gdb; MCP; Binary Ninja |
| `ninqlib/demos.py`, `toy.py` | build demo and toy binaries; fixtures |
| `ninqlib/js/rewrite.js`, `js/vendor/acorn.js` | operator rewriting |
| `ninqlib/js/ninq.js`, `js/ui.js` | ninq's and the bench's JavaScript words |
| `ninqlib/js/fmt.js`, `fmt_formats.js`, `fmt_tools.js` | `ninq/fmt` |
| `ninqlib/js/store.js`, `js/shapes.js` | store and shapes (page + server) |
| `ninqlib/ui/index.html`, `app.js`, `widgets.js`, `app.css`, `agent.md` | the page; the agent's guide |
| `ninqlib/presets/*.js` | 40 ready-made benches, groups a–j (the README still says 36) |
| `ninqlib/examples/*.js` | 25 example scripts with captured outputs; recipes |
| `ninqlib/design/fmt-examples.md` | design of `ninq/fmt` as 24 examples |
| `binqlib/host.py`, `engine.py`, `js/prelude.js` | binq's host, engine, JavaScript side |
| `binqlib/macho.py`, `chained.py`, `elf.py` | object file readers |
| `binqlib/lift_x86.py`, `lift_arm64.py`, `lifters.py`, `state.py`, `values.py` | lifting to expressions |
| `binqlib/flow.py`, `explore.py`, `callee.py`, `match.py`, `prove.py` | analysis and proofs |
| `binqlib/cache.py`, `emucheck.py`, `docs.py`, `epson.py`, `printer.py`, `errors.py` | answer cache; emulator check; documents; Epson names; printer; errors |

Tests: `tests/test_ninq.py` (22), `test_ninq_bench.py` (63), `test_ninq_fmt.py` (33),
`test_ninq_widgets.py` (16), `test_ninq_binja.py` (3), `test_binq_*.py` (108 across 10 files).

This ticket: `ttmp/2026/12/05/REWB-001-…/scripts/01-wasm-feasibility/` (the probe),
`diary/01-investigation-diary.md`.

## Appendix B — HTTP routes of the original (`server.py: Handler.api`)

| Method | Path | Handler | Notes |
|---|---|---|---|
| GET | `/` , `/static/*` | `Handler.static` | `store.js`, `shapes.js` served from `js/` |
| GET | `/api/info` | inline | workspaces, presets, seq, agent, config |
| GET | `/api/project` | inline | shared slices |
| GET | `/api/events?since&wait` | `App.since` | long-poll |
| GET/POST | `/api/workspaces` | `Workspaces.list` / `App.create` | create from preset or source |
| GET/POST | `/api/agent` | `Agent.entries` / `Agent.send` | modes ask, propose, js |
| POST | `/api/agent/stop`, `/api/agent/reset` | `Agent.stop/reset` | |
| GET | `/api/ws/<n>?force` | `App.run` | the bench |
| PUT | `/api/ws/<n>/script` | `App.mutate(op: write)` | save and run |
| GET/POST | `/api/ws/<n>/state` | `App.state_now` / `App.mutate` | |
| POST | `/api/ws/<n>/dispatch` | `App.dispatch` | actions, by, client, why |
| POST | `/api/ws/<n>/prefetch` | `App.prefetch` | |
| POST | `/api/ws/<n>/refresh` | `App.refresh_tiles` | |
| GET | `/api/ws/<n>/docs` | `App.bench_docs` | Store menu |
| POST | `/api/ws/<n>/tiles/<id>/query` | `App.tile_query` | pages of big values via shapes.js |
| GET | `/api/ws/<n>/blame?paths` | `App.blame` | who changed each path |
| POST | `/api/ws/<n>/restore` | `App.restore` | History ↺ |
| GET | `/api/ws/<n>/proposal` | `App.proposal_of` | |
| POST | `/api/ws/<n>/proposal/accept\|reject` | `App.settle` | |
| POST | `/api/ws/<n>/undo`, `/redo` | `App.undo` | |
| GET | `/api/ws/<n>/history?limit` | `History.list` | |
| POST | `/api/ws/<n>/apply` | `Runner.apply` | tray Apply |
| POST | `/api/ws/<n>/eval` | `Runner.eval` | console JS |

Errors: `BinqError` → 400 `{error}`; anything else → 500 `{error: 'Type: message'}`; bodies over
4 MiB are refused.

## Appendix C — Host requests (`{do: …}`) by sender

Produced with `grep -o "do: '[a-zA-Z_.]*'"` over the JavaScript files.

| Sender | Requests |
|---|---|
| `binqlib/js/prelude.js` | `run`, `report`, `log`, `param`, `require`, `write`, `session`, `fingerprint` (see `binqlib/host.py: do_*`) |
| `ninqlib/js/ninq.js` | `report`, `previous`, `fmt_param`, `fragment_extra`, `types_declare`, `edit_begin`, `edit_apply`, `edit_end`, `debug_start`, `debug` |
| `ninqlib/js/ui.js` | `ui_bench`, `ui_state`, `ui_selected`, `ui_slice`, `ui_keys`, `ui_select`, `ui_effect`, `ui_producer`, `ui_emit`, `ui_tile_value`, `ui_doc`, `ui_fixture`, `ws`, `wss`, `apply_now`, `eval_result` |
| `ninqlib/js/fmt.js` | `fmt_read`, `fmt_glob`, `fmt_codec` |
| `fmt_formats.js`, `fmt_tools.js`, `shapes.js`, `store.js`, `rewrite.js` | none |

## Appendix D — Engine operations

From `grep -o "^@op('[^']*')"`. "Kind" is the proposed home under D3: **G** generic (TS only),
**A** analysis (TS wrapper over Rust), **X** dropped or deferred.

| Group | Ops | Kind |
|---|---|---|
| binary | `bin.open`, `bin.arch`, `bin.archs`, `bin.info`, `bin.sha256`, `bin.fn`, `bin.fns`, `bin.cls`, `bin.at`, `bin.has`, `bin.symbols`, `bin.imports`, `bin.exports`, `bin.strings`, `bin.data`, `bin.sections`, `bin.bytes`, `bin.stringRefs`, `bin.importCalls`, `bin.calls`, `bin.refs`, `bin.compare` | A |
| classes | `cls.fn`, `cls.fns`, `cls.vtable`, `vtable.slot`, `vtable.address`, `vtable.entries` | A |
| function | `fn.info`, `fn.strings`, `fn.calls`, `fn.find`, `fn.never`, `fn.neverNamed`, `fn.always`, `fn.branches`, `fn.steps`, `fn.summarize`, `fn.callers`, `fn.callees`, `fn.il`, `fn.cfg`, `fn.context` | A |
| matches | `match.guard`, `rows.guard`, `match.guardedBy`, `match.arg`, `matches.resolve`, `matches.after`, `match.il`, `match.target` | A |
| summaries, formulas | `summary.over`, `summary.output`, `summary.paths`, `summary.equals`, `sym.input`, `sym.fn`, `formula.over`, `formula.equals`, `formula.against`, `comparison.samples` | A |
| data, types | `data.array`, `data.read`, `data.address`, `data.offset`, `data.as`, `types.get`, `types.refs`, `types.decode` | A |
| graphs | `graph.paths`, `graph.edges` | G over A data |
| values | `value.prop`, `value.rows`, `value.is`, `value.hole`, `value.plus`, `value.logic`, `value.choose`, `value.origin`, `value.canBe` | G (origin/canBe: A) |
| rows | `rows.map`, `rows.where`, `rows.any`, `rows.every`, `rows.flatMap`, `rows.sort`, `rows.unique`, `rows.concat`, `rows.limit`, `rows.keyBy`, `rows.join`, `rows.one`, `rows.first`, `rows.last`, `rows.at`, `rows.count`, `rows.pick`, `rows.includes`, `rows.text` | G |
| documents, text | `doc.open`, `doc.list`, `doc.at`, `doc.keys`, `doc.rows`, `doc.value`, `doc.has`, `doc.sha256`, `doc.same`, `ppd.choices`, `ppd.constraints`, `text.has`, `text.capture`, `text.all`, `text.between` | G |
| claims | `strict`, `expect`, `facts`, `why`, `claim`, `suite`, `requires`, `explain`, `param` | G |
| streams (ESC/P-R) | `stream.read`, `stream.commands`, `stream.insert`, `stream.replace`, `stream.preserve`, `stream.get`, `stream.sha256` | G |
| evidence, projects | `crash.open`, `crash.bind`, `crash.exception`, `crash.thread`, `thread.frames`, `thread.frame`, `thread.regs`, `frame.match`, `frame.arg`, `compare.counts`, `compare.fn`, `project.open`, `project.arch`, `project.bin`, `project.binaries`, `project.links` | A (crash.* reading only) |
| annotations, files | `annotate`, `layer.list`, `files.bytes`, `files.list` | G |
| actions | `emit`, `patch.binary`, `patch`, `ask.user`, `experiment` | G + A (patch encoding); `install` X |
| oracle | `oracle.color`, `oracle.engine`, `oracle.ask`, `oracle.samples`, `oracle.image` | X |

## Appendix E — Feasibility measurement

From `scripts/01-wasm-feasibility/README.md` (2026-12-05, rustc 1.88.0, node v24.18.0):
a crate with `object` 0.36 and `iced-x86` 1.21 compiled to `wasm32-unknown-unknown` is 426,949
bytes (131,661 gzipped). On `demo:proto` it instantiates in 2.9 ms and, in 18.6 ms, lists 30
sections with entropy and 17 functions, disassembles `crc16` with the same instructions as
`objdump -d -M intel`, and finds 13 direct calls. Nine of those calls go to PLT stubs, which print
as `sub_…` until PLT naming (`elf.py: stubs()`) is ported. Lifting and flow analysis were not
measured.

## Appendix F — Where to start reading the code

1. `tools/ninqlib/README.md` — the user-facing description of everything above.
2. `tools/ninqlib/presets/b-navigate.js` and `i-files.js` — what a bench looks like.
3. `tools/ninqlib/server.py: Handler.api` → `App.run` → `bench.py: Runner.run` → `Runner.evaluate`.
4. `tools/binqlib/host.py: Host.door` and `tools/binqlib/engine.py: Engine.node`.
5. `tools/ninqlib/js/store.js: reduce, diff, touches` and `ui/app.js: dispatch, accept`.
6. `tools/binqlib/flow.py: Flow` and `lift_x86.py: Lifter` — only when starting P3.
