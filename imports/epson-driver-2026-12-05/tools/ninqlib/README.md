# ninq

binq's way of asking questions about compiled programs, with the reach of a
disassembler like Binary Ninja: whole-binary questions, four listing levels,
C types, an annotation database, crash reports and debuggers, several
binaries as one program, and actions (emit, patch, install, experiments)
that are dry runs until you say so.

ninq is a layer on binqlib. It uses binq's QuickJS host, its plans, its
evidence (basis, assumptions, unchecked calls) and its lifters, and adds
operations and JavaScript words of its own. It reads Mach-O (as binq does)
and ELF (Linux), so it runs on Linux against the toy driver in
`tests/fixtures/ninq/toy`, which has the Epson driver's class and function
names and reproduces its CopyMode crash.

```
python3 tools/ninq.py toy                                    # build the toy driver
python3 tools/ninq.py run tools/ninqlib/examples/01-first-script.js --toy
```

Needs the `analysis` dependency group (capstone, lief, quickjs, z3-solver,
pycparser). Crash reports and `debug()` need gdb on Linux; `debug()` uses
lldb's Python module on a Mac (written, not tested here). Building the toy
needs a C++ compiler.

## What a script can do

Everything binq has, and:

| | |
|---|---|
| plain operators in lambdas | `m => m.key === 'CopyMode' && m.address > 0x1380` is recorded into the plan (scripts are rewritten with acorn before they run) |
| whole binary | `bin.calls(p)`, `bin.refs(x)`, `fn.callers()`, `fn.callees()`, `bin.callgraph().from().to().paths()` |
| listings | `fn.il('asm' \| 'llil' \| 'mlil' \| 'hlil')`, `match.il(level)` |
| C types | `bin.types.declare(c)`, `types.get(name)`, `v.field(base, 'Struct.member')`, `bin.fieldRefs(type, member)` |
| annotations | `.rename()`, `.comment()`, `.tag()`, `.retype()` on functions, matches and values; `show.highlight/note/table`; one JSON layer per binary under `.ninq/layers`, with author, reason, confidence and basis; `ninq layer FILE [--undo]` |
| parameters | `param.slider/choice/toggle/text/file` are plan nodes; `ninq params` lists them; `ninq live` re-answers for each line of JSON on stdin and reuses what didn't change |
| verdicts | `fn.never(p, {through: true})` follows callees; `value.canBe(x)`, `value.origin()` |
| evidence | `evidence.ips(path).bind(bin)`: frames as functions, calls and listing lines (basis observed); `ninq crash` writes such a report on Linux |
| debugger | `debug(bin, {args, stdin}, d => ...)`: `breakAt(matches)`, `continue()`, `s.value('hole')`, `s.arg(n)`, `s.read(addr, n)` (needs `--allow debug`) |
| comparison | `bin.compare(other)`: pairs by name, hash, similarity; `.fn(name)` diffs the listings |
| projects | `project('epson:driver')`: links through `dlsym`, virtual calls by vtable slot, one call graph over all files |
| fragments | binq's, plus `.types(c)`, `.idiom(pattern, fn)` (how a call reads in listings) and `.link(pattern)` (more by-name lookups) |
| actions | `emit.json/text/markdown/python/c`, `patch(bin).at(fn).ret(0).verify(...).write(path)`, `install(patch, {to})` + `ninq rollback`, `experiment(...)`, `ask.user(...)` |
| gates | `action.requires(answer, {atLeast: basis})`: blocked unless the answer is yes (and strong enough) |
| agents | `edit(bin, {actor, policy}, b => ...)` applies changes one by one, with a policy deciding written / waiting for review / refused; `ninq serve` is an MCP server (tools `ninq_run`, `ninq_params`, `ninq_layer`) |
| kept answers | `report(x, {name, keep: true})`, `previous(name)`; `ninq watch` re-runs when a file the answers read changes |

Nothing outside `.ninq` changes without `--apply`, and then only within the
abilities (`--allow write-db | install | sign | debug | ask | ...`) and
folders (`--allow-write PATH`) given. As with binq, nothing here prints.

## Binary Ninja

With `NINQ_BACKEND=binja` and Binary Ninja's Python API importable (a
license with headless Python), `il('llil' | 'mlil' | 'hlil')` gives Binary
Ninja's own ILs, and `ninq layer FILE --binja OUT.bndb` writes the layer's
names, comments, tags, highlights and C types into a Binary Ninja database.
The rest stays ninq's. `binja.py` was written against Binary Ninja's
documented API without a Binary Ninja install; `tests/test_ninq_binja.py`
checks it against a stand-in with the same names.

## Files

| | |
|---|---|
| `tools/ninq.py` | the command line |
| `host.py` | the QuickJS host: binq's, plus the rewrite, abilities, kept answers, edit and debug sessions |
| `js/rewrite.js`, `js/vendor/acorn.js` | operators in lambdas become plan nodes |
| `js/ninq.js` | the JavaScript words |
| `ops.py`, `ops_types.py`, `ops_evidence.py`, `ops_actions.py` | the operations the plans call |
| `index.py`, `listing.py` | the whole-binary index, and the four listing levels |
| `ctypes_c.py` | C declarations and LP64 layouts (pycparser) |
| `layer.py` | the annotation layer |
| `actions.py` | encoding patches, installs and rollbacks, edit sessions, emitted files |
| `project.py` | several binaries, links by name, virtual calls |
| `debug.py` | `ninq crash` and `debug()` (gdb MI; lldb on macOS) |
| `mcp.py` | `ninq serve` |
| `binja.py` | the optional Binary Ninja backend |
| `toy.py` | builds the toy driver (13.50 and 13.51) |
| `../binqlib/elf.py` | ELF support for binq (also used by binq) |
| `examples/` | 25 scripts, simple to complex, each with its captured output; `examples/capture.py` re-runs them |
| `ui/` | the bench in a browser: `index.html`, `app.js`, `widgets.js` (the general-purpose widgets), `app.css`, the agent's guide `agent.md` |
| `js/fmt.js`, `js/fmt_formats.js`, `js/fmt_tools.js` | `ninq/fmt`: grammars for bytes, the standard formats and network layers, and the tools (explore, scan, frames, sessions, exports) |
| `js/shapes.js` | the shapes of tile values (rows, tree, intervals, …), and the filters, pages and pivots over them; the page and the server run this same file |
| `design/fmt-examples.md` | the design of `ninq/fmt`, as 24 examples, with what was built |
| `bench.py` | runs a workspace's script, remembers what it read and binds, writes its state back into it, applies trays |
| `js/store.js` | the bench's store: built-in reducers (layout, selection, params, the `nav` cursor), slices, diffs; the page and the server run this same file |
| `server.py` | a standard-library HTTP server in front of the workspaces |
| `agent.py` | the sidebar agent: one tool, `eval(code)`; providers `anthropic` and (offline) `mock` |
| `ops_ui.py` | operations benches lean on: sections/entropy, bytes, `fn.cfg()`, string and import tables, decode |
| `demos.py` | small Linux x86-64 programs for the presets (`tests/fixtures/ninq/demos`) |
| `presets/` | 36 ready-made benches, grouped a–j (a tour, reading code, whole-binary, types, evidence, versions, changes, the agent, formats with `ninq/fmt`, the general-purpose widgets) |

## Bytes and formats (`ninq/fmt`)

A grammar is built from components with fluent calls, and the same grammar decodes, encodes, documents itself, checks
itself and becomes tiles. Lambdas run as plain JavaScript (scripts that import `ninq/fmt` aren't rewritten there):
`r => …` runs while decoding, with what the struct has read so far (`r.$up`, `r.$root`, `r.$index`, `r.$param`…);
`p => …` runs once, while the grammar is built from parameters.

```js
import { struct, magic, u8, u16, bytes, enumOf, choice, crc16, decode, src } from 'ninq/fmt'

const Frame = struct('Frame', {
  sync: magic([0xaa, 0x55]),
  len:  u8.derive(r => r.body.length).doc('How many bytes body has.'),
  cmd:  enumOf(u8, { ping: 1, read: 2, write: 3 }),
  body: bytes(r => r.len),
  crc:  u16.check(crc16('modbus').over('len', 'cmd', 'body')),     // checked when decoding, computed when encoding
}).endian('be').doc({ summary: 'A frame of the demo protocol.', spec: 'demo:proto' })

const f = decode(src.bytes([0xaa, 0x55, 2, 2, 0, 0x10, 0x90, 0xa1]), Frame)
f.cmd.run()           // 'read'       f.crc.span()  // { start: 6, end: 8, size: 2, … }       f.issues()  // [] (or what failed, where)
Frame.encode({ cmd: 'read', body: [0, 0x10] })     // a source: .hex() is 'aa 55 02 02 00 10 90 a1'
export default ui.bench('Frame', { hex: f.as(ui.hex()), tree: f.as(ui.tree()), docs: ui.docs().of(Frame) })
```

- **Components**: integers (`u8`…`u64`, `i…`, `.le`/`.be`, `varint`, `bits`), floats, `bool`, `bytes`, `str`/`cstr`,
  `magic`, `pad`/`align`, `computed`, `struct`, `array` (`.count()`, `.until()`, `.size()`), `choice` and `table`
  (dissector tables you can add to), `at`/`ptr` (positioned parts), `when`, `lazy`, `sub`, `union`, `inflate(codec)`
  and `transform` (zlib, gzip, lzma, xz, bz2, xor, base64, hex text, SLIP, COBS, HDLC), `enumOf`/`flagsOf`.
  `.map()`, `.scale()`, `.unix()`, `.hex()`, `.show()`, `.expect()`, `.valid(test, why)` and `.check()` change what a
  value is or says; `.named('x')` names a value. A rule across parts reads `r.$up` (the struct around) or `r.$root` (the
  whole). A wrong method or field name is caught with a suggestion; fragments add methods of your own.
- **Checks** report instead of throwing: CRCs (the usual catalogue, each checked against its standard check value), sums,
  Fletcher, Adler-32, the internet checksum. A short file decodes as far as it goes, with the issue at the place it broke.
- **A decoded value** is a handle: fields by name, `.run()` (the value now), `.span()`, `.issues()`, `.tree()`, `.hex()`,
  `.bytes()`, and the query names of ninq's rows (`.select()`/`.map()`, `.where()`, `.sort()`, `.limit()`, `.unique()`,
  `.pick()`, `.first()`, `.last()`, `.at(n)`, `.count()`, `.any()`, `.every()`; `.run()` gives the rows). A field named
  like a method wins; `$name` is always the method. `.as(ui.hex())`, `ui.tree()`, `ui.table()`, `ui.docs()`, and also the
  hierarchies (`ui.treemap()`, `ui.icicle()`, `ui.sunburst()`, sized by bytes) and `ui.ranges()` (its byte layout).
- **Docs**: `.doc(text | { summary, details, see, units, spec, example } | (value, r) => text)` on any component;
  `.docs()` gives doc-shaped data (types, fields, offsets, who reads what, cross-references) for tooltips and pages,
  and `toMarkdown()` a page. `.ir()` and `.deps()` describe the grammar as data and as a graph.
- **Positions are numbers** everywhere (`at`, `offset`, `start`, `from`…); tables and byte layouts show them in hex.
  Anything that takes a position also takes `'0x1f'`. **Bytes**: what makes bytes returns a source (`encode()`,
  `framing.wrap()`, `handle.bytes()`, `src.glob()`'s files…), and what takes bytes takes any of a source, a decoded value,
  a `Uint8Array`, an array of numbers, a binary's bytes (`files.bytes()`, `bin.bytes()`, a codec's output: worked out
  then and there). `encode()` places positioned parts (`at`) too, so a file can be written back.
- **Formats** (`ninq/fmt/formats`): ELF, PNG, gzip, ZIP, pcap and pcapng, Intel HEX and S-records (`src.ihex()` gives a
  memory image: map, gaps, bytes at an address), ESC/P-R print jobs. **Network** (`ninq/fmt/net`): Ethernet, ARP, IPv4,
  IPv6, ICMP, UDP, TCP, HTTP with port tables, and `capture(file)`: `.packets()` decoded layer by layer, and
  `.conversations()` (TCP connections and UDP flows) with `sent(side)`, `segments()` and `messages(grammar, { framing })`:
  both sides cut into messages, in time order.
- **Tools** (`ninq/fmt/tools`): `explore()` (entropy, strings, record strides, counts, a draft grammar), `explore.diff()`,
  `explore.checksum()` (`at: -1` counts from the end, for messages of different sizes), `explore.align(samples)` (messages
  of one kind lined up: what each offset holds, and `suggest()` for session steps), `scan()` (what's embedded, each
  found part validated by its grammar), `frames()` (a stream cut into frames: a framing is a splitter and a codec,
  `framing.delimited(byte, codec)` or `framing.between(start, end, codec)`; `slip()`, `cobs()`, `hdlc()`, `stx()` are
  those with the usual bytes; `{ between: grammar }` decodes what's between frames), `session()` (a format described step by step, every step an action of the
  bench, so the person and the agent share it, see it in History and can undo it), `toKaitai()` and `toC()`.
- **Parameters**: one `param` for scripts, grammars and plans: `param.slider/number/hex/choice/toggle/text/file(name,
  { value, … })`. `.value` reads it where it's read (a tile that reads it is built again when it changes).
- **Checks**: `check('What is checked?', () => true | false | { ok, why })` is a verdict with basis `tested` that says
  where it ran; `check.same(a, b, { grammar })` compares bytes and names the field of the first difference.
  `ui.badge().of(check(…))` shows it; a badge refuses a hand-written `basis: 'tested'`.

`design/fmt-examples.md` has the design as 24 examples, and says which parts were built. The `i-` presets use it on
real files: ELF, PNG, gzip and ZIP files of the system, the loopback capture, the ESC/P-R captures, firmware as Intel
HEX, an unknown file described step by step, and a capture of a made-up DSP's control protocol (`i-dsp`, from
`tests/fixtures/ninq/captures/dsp.py`) worked out from the bytes. `tests/test_ninq_fmt.py` checks each against an
independent reader (readelf, zlib, zipfile, objcopy, the demo's own parser, tools/escprctl.py, the DSP simulator's
own parser).

## The bench (`ninq ui`)

```
python3 tools/ninq.py ui --toy          # build the demos (and the toy), seed the presets, open http://127.0.0.1:8765
```

A **workspace** is a JavaScript file that ends in `export default ui.bench(title, { tileId: node.as(ui.kind()) })`.
Each tile is a query shown as a widget (listing, table, CFG graph, hex with colored fields, struct, diff, heat map,
…). The page docks the tiles; **drag** a tab to re-dock it, **click** a row/line/node to select it, move a **slider**.
Every such change — and everything the agent does — is written back into the script's `.state({ layout, selection,
params, closed })`, so the script is always the whole story and can be shared or re-run with `ninq run`.

### The state is a store

Every change is an **action** (`{ type: 'nav/goto', fn: 'rx_byte' }`) applied by pure **reducers**. The page applies it
at once and the server applies it for real, with the same file (`js/store.js`), then writes the state into the script
and logs the action (Ctrl+Z / Ctrl+Shift+Z, and a History menu that shows who did what). A run remembers which paths
of the state the script read; an action that changes none of them doesn't run the script, and the page redraws only
the tiles bound to what changed.

```js
const marks = ui.slice('marks', { initial: [], reducers: {                    // state of the script's own
  toggle: (l, a) => l.includes(a.address) ? l.filter(x => x !== a.address) : [...l, a.address] } })
ui.keys({ b: s => marks.toggle({ address: s.nav.address }) })                 // recorded once, filled when pressed
ui.effect('nav/goto', a => a.fn ? a : { ...a, fn: proto.at(a.address).name })   // on the server, may ask questions

export default ui.bench('Cursor', s => {                                       // what this function reads, the bench watches
  const fn = proto.fn(s.nav.fn || 'rx_byte')                                  // nav.fn changes → run again
  return {
    code: fn.il('hlil').as(ui.listing({ sync: true })),                        // follows the cursor; clicks and calls move it
    asm: fn.il('asm').as(ui.listing({ sync: true, marks: ui.bind('marks') })), // bound: drawn by the page
    list: ui.table().of(ui.bind('marks')),
  }
})
```

`ui.nav` is the built-in cursor (`goto`, `back`, `forward`; Alt+← and Alt+→); `ui.cursor('nav', { fn: 'main' })` says
where it starts. `ui.cursor('left', { fn })` makes another one, and tiles with `sync: 'left'` follow it, so a bench can
show two functions side by side, each with its own listings and bytes (`presets/b-side-by-side.js`). Reducers are checked when the script
runs: they may use only their arguments and JavaScript itself, because they are shipped to the page as text.
Handlers (`on: { click, dblclick, call }`, `ui.keys`) are recorded once on stand-ins for the event and the state, so
they are data the page fills in. `presets/b-navigate.js` shows all of it; `presets/a-tour.js` uses it on `/usr/bin/ls`.

### Tiles built alone, selectors, background work

A tile written as a function of the state, `code: s => proto.fn(s.nav.fn).il('hlil').as(ui.listing())`, is a
**builder**: it is built alone, its reads are recorded, and an action that changes one of them builds that tile again
and no other (the script doesn't run). A builder may read **other tiles' values** (`s.tiles.fns`) and **selectors**
(`ui.select('big', s => s.tiles.fns.filter(f => f.size >= s.min))`, read as `s.derived.big`). Selectors are pure like
reducers, so the page works them out too: a tile bound to one (`ui.table().of(big)`) is redrawn with no request. Each
tile's footer says what it read; the **Store** menu shows what runs where, what each tile read, and who last changed each
part of the state, and why.

Requests work on tiles for `--budget` seconds (default 1); the tiles left are drawn as *working* (or dimmed, with their
last value, when they are being worked out again) and arrive as they finish. Newer work cancels older work for the same
bench between two steps of a query. Hovering a call or a node of a synced tile **prefetches** what its tiles would need.
Each tile is **tagged** with the files it read; when one changes on disk (or `apply()` writes it), the tiles that read it,
in every bench, are worked out again (`↻` in a footer does it by hand).

**Feeds** are lists the server appends to: `const stops = ui.feed('stops')`, and `ui.producer(stops, emit => …)` runs
on the server when `feeds/start` is dispatched, emitting items as they come (`presets/e-stream.js` runs gdb and shows
each stop as it happens). `ui.buttons([{ label, do: action }, { feed: stops }])` dispatches actions, and starts and
stops feeds. A producer holds its bench while it runs.

### Widgets

Besides the widgets made for code (listing, CFG graph, hex, struct, …), there are general-purpose ones; what they show
is up to the script. Each takes one **shape** of data (`js/shapes.js`), so a value can be shown with any widget that
takes its shape: click a tab's widget name to show it another way (kept in `look.views`), and `ui.auto()` (or a bare
value) picks the first.

| shape | the data | widgets |
|---|---|---|
| rows | `[{ … }]` | `table` (sparklines for lists of numbers), `log`, `pivot`, `board`, `gallery`, `bars` |
| tree | `{ name, size?, children }` (or any object) | `tree`, `icicle`, `treemap`, `sunburst` |
| intervals | `[{ start, end \| size, label?, lane? }]` | `ranges` (zoomable, with a minimap), `timeline` (lanes, events as ticks) |
| messages | `[{ from, to, at, label? }]` | `sequence` |
| edges | `[{ from, to, value? }]` | `graph`, `sankey`, `matrix` |
| matrix | `{ rows, cols, values }` or `[{ row, col, value }]` | `matrix` (ordered by name, sum or clustering), `heat` |
| series | `[n]`, `[{ x, y, series? }]` | `plot` (line, scatter, area, bar, step, histogram) |
| pixels | `[[n]]`, `{ width, data \| hex }` | `pixels` (gray, heat, viridis, bits, RGB, RGBA, RGB565; width, offset, zoom) |
| pair | `{ before, after }` | `structdiff` (aligned by path, only what changed) |
| object | `{ … }` | `inspector` (a property sheet; edits are actions), `json` |

Three things are shared instead of built into each widget:

- **Selection is state.** A click selects an item; a drag across a plot, ranges, a timeline, pixels or a sequence's
  time gutter selects a range `{ from, to, field }`; shift/ctrl-click builds a set `{ set, field }`; a pivot cell
  selects `{ match }`. It is `selection.<tile>`, so builders read it like anything else.
- **Links** are options: `ui.table({ filter: 'plot' })` keeps the rows inside the plot's selection, `{ highlight:
  'plot' }` dims the others, `{ tile: 'plot', field: 'ms' }` says what to compare. A brush over intervals keeps the rows
  that overlap it. The page does it, with no request.
- **Views**: what a widget keeps of its own (a pivot's grouping, a matrix's order, a plot's mark, a pixel grid's width)
  is `views.<tile>`, so it is written into the script and undone like the rest.

Edits are actions. `on: { brush, change, move }` join `click`: a board's `move` is a card dropped in another column, an
inspector's `change` an edited value. A board or an inspector bound to a slice (`ui.inspector().of(ui.bind('settings'))`)
with no handler edits it with `edit/set { path, value }`: any slice gets an editor with no reducer to write.
`ui.gallery().of([a.as(ui.plot()), b.as(ui.pixels())])` shows tiles in miniature, with a detail view.

Big values go to the page in part: rows by page (sorted, filtered and grouped on the server, with the same `shapes.js`),
the children of big trees on demand, intervals by the window in view with an overview for the minimap. The `j-`
presets use all of it on real data (`/bin/ls`, the loopback capture, logo.png, the ESC/P-R captures), and
`tests/test_ninq_widgets.py` checks them against readelf, a pcap parser and a PNG decoder of its own.

### Provenance, proposals, sharing

Every action is logged with who did it and, when given, why (`dispatch(action, { why })`). Undo undoes only what that
step changed, so it leaves streams and other people's changes alone; History's `↺` puts the bench back as it was after
any step. Several pages on one bench stay in step: the server orders changes (a revision number), and each page puts its
own unanswered actions on top of the newest state.

The agent can work on a **copy**: choose *Propose (on a copy)* in the sidebar. Its changes go to `<name>.proposal`, and a
banner offers to look at it, accept it (the bench becomes the copy, logged as one step), or reject it.

A slice or cursor can be shared by every bench of the project: `ui.slice('focus', { scope: 'project' })`, or
`ui.cursor('proto', { shared: true })` (`presets/b-shared-cursor.js`: make two workspaces from it, move in one). The URL
follows the cursors (`#bench?nav=main@0x1189&left=crc16`): **Link** copies it, and opening it puts the cursors there.

The **agent** (right sidebar, toggleable) has one tool, `eval(code)`, which runs after the workspace script: it can
query, add/dock/close tiles, `dispatch()` any action (move the cursor, select, set parameters, use a slice), undo,
make new workspaces, and apply changes — all written into the script, and logged as the agent's. Set `ANTHROPIC_API_KEY` (and optionally `--model`) for the real agent, or `--agent mock` to run code you
give it offline. Switch the sidebar to **JS** to run the same `eval()` yourself. `ui/agent.md` is the agent's guide.

Nothing is written to binaries or annotation layers unless the agent calls `apply()` or you press Apply on a tray,
and then only within the server's `--allow` and `--allow-write`. As everywhere in ninq, nothing prints.

## Known limits

- The listings are binq's analysis replayed, not a decompiler: no
  structuring into if/while, and no variable recovery beyond stack slots.
- `fn.callers()` and `bin.calls()` come from a linear sweep; code reached
  only through tables of pointers is found when binq's flow finds it.
- Virtual calls in a project go to every class's method in that slot (V1).
- Link by name needs the name as a constant at the `dlsym` call.
- Patches: `ret`, `nop`, `jump`, raw bytes; x86-64 and arm64. Mach-O files
  are re-signed ad hoc with `--allow sign`.
- `debug()` on macOS and the Binary Ninja backend are untested here.
