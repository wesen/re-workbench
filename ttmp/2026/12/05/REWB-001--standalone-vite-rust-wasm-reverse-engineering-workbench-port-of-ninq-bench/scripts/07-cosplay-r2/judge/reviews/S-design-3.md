# Review of S-design-3

## Must change

1. **Every float, and not inside tile values.** "`PyFloat`, so an entropy the original held as a Python float hashes as
   `0.0`/`-0.0`": integral non-zero floats matter too: `.eh_frame_hdr` of proto, proto-stripped and shapes has entropy
   `3.0` (probe of the original), which `pyjson.dumps` writes `3` (`pyjson.ts:45-48`). Mark every entropy, sections and
   bytes. And "A `Number` subclass survives `JSON.stringify` unchanged, so only `dumps()` has to look": `App.run` hands
   tiles back as objects. Probe: vitest's `toEqual(PyFloat(3), 3)` fails; `wire()` turns a `Number` object outside a
   tile into `{}` (`wire.ts:53-55`); `value.eq` would see `PyFloat(0) === 0` as false. Hash with the markers in
   `Runner.evaluate`, then put plain numbers (keeping -0) in the value.
2. **"One `Bin` value"** still needs `engine.py`'s `json()` guard (`binqlib/engine.py:216-221, 411-421`): a tile whose
   plan is `bin(path)` fails in the original with `A ElfFile has no printed form` (probe).
3. "`size ≤ 65536`": the original clamps rather than refuses (`ops_ui.py:56`); `b.bytes('0x1000', 100000)` reads 65536
   bytes (here failing `Address 0x1000 is outside dwxread`).

## Cut

- "`value.logic`/`value.not`" and "`&&`/`||`/`!`": the brief asks for property reads, `===` and `>`.
- "`sha2` is hand-written": nothing shows a SHA-256; tile evidence keeps only file names (`bench.py:733-737`).
- "the seven demo binaries and the toy driver": no task script needs the toy driver.

## Framework changes

- "new C-ABI entries `rewb_open`, `rewb_read`": say when a handle is freed; `Engine.files` lives with each host.
- "stays replayed, with the reason `file:/usr/bin/ls`": and after Controls choose `demo:dwx` too, because `App.choose()`
  (`app.ts:217-226`) keeps a ReplayRunner while the body is unchanged. Decide whether a rerun tries live first.

## Keep

- "ELF parsed by hand": your probe holds (`object` 0.39.1 needs `ruzstd`, `sha2` is not in the offline registry).
- "compared with the recorded hash, not with a re-hash": right; `live.test.ts:66-67` would re-hash these tiles.
- "`bin.open` refuses a machine file with `NotPorted`".
- "Hints that need `difflib` are dropped": tile errors carry the message only (`bench.py:740`).
- "the `sections` preset verbatim (for `demo:dwx` and `demo:libtlv`…)": libtlv's hex tile fails in the original
  (`Address 0x2000 is outside libtlv.so.2.4.1`), a good case.
