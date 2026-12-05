# binq

Ask questions about compiled programs in short JavaScript scripts.

You write what you want to know in JavaScript, which runs in QuickJS. Python
reads the machine code, works out the values and says how sure it is.

```js
const { gray } = require('./lib/gray')
const inside = bin('epson:NativeEngine').fn('ColorChange::GetAppliedGrayScaleImpl')
  .summarize(f => f.out(2, { bytes: 4 }), { inputs: { rgb: v.field(v.arg(1), 0) } })

report(inside.equals(gray))
```

```json
{ "answer": "yes", "basis": "proved", "how": "all 16777216 inputs" }
```

This proves that a function inside Epson's app computes the grayscale formula in
`lib/gray.js`, for every possible color. It comes from
[script 49](../../ttmp/2026/12/01/EPSON-001--macos-epson-et-8550-reverse-engineering-laboratory-setup/scripts/js/49-analyze-epl-grayscale.js).

## Try it on your own program

You need a Mac with Apple's command line tools and [uv](https://docs.astral.sh/uv/).
You don't need a printer or Epson's software.

```sh
git clone https://github.com/wesen/2026-12-01--epson-driver.git
cd 2026-12-01--epson-driver
uv sync --group analysis
mkdir demo
```

Make a small program, `demo/demo.c`:

```c
#include <stdio.h>
int price(int kind) {
    switch (kind) { case 0: return 10; case 1: return 25; case 2: return 40; case 3: return 99; default: return -1; }
}
int main(int argc, char **argv) { printf("%d\n", price(argc)); return 0; }
```

Ask about it, in `demo/demo.js`:

```js
const demo = bin('demo/demo')

report(demo.fn('price')
  .summarize(f => f.ret({ bytes: 4, signed: true }), { inputs: { kind: v.arg(0) } })
  .over({ kind: [0, 1, 2, 3, 4] }))
```

Build and run:

```sh
cc -O1 -fno-inline -o demo/demo demo/demo.c
uv run python tools/binq.py run demo/demo.js
```

The answer, shortened here to one line per row:

```json
[
  {"kind": 0, "output": 10},
  {"kind": 1, "output": 25},
  {"kind": 2, "output": 40},
  {"kind": 3, "output": 99},
  {"kind": 4, "output": -1}
]
```

binq read the compiled program, not the C file.

## What you can ask

| Question | Start with |
|---|---|
| Which functions does this one call, and with what? | `fn.calls(code.call('Name', $.a, $.b))` |
| What does it return for these inputs? | `fn.summarize(f => f.ret(), …).over(…)` |
| Do two functions always do the same thing? | `summary.equals(other)` |
| Under which condition does this call happen? | `match.guard()` |
| Does it ever call this? | `fn.never(code.call('Name'))` |
| What is in this table? | `bin.data('name').array(struct({ … }))` |
| What do the settings files say? | `doc.plist(…)`, `doc.ppd(…)`, `doc.json(…)` |

Scripts can also define parameters, bundle reusable parts as fragments, and build
command bytes. The [guide](../../ttmp/2026/12/01/EPSON-001--macos-epson-et-8550-reverse-engineering-laboratory-setup/reference/03-binq-guide-runnable-examples-and-results.md) shows them all.

## How sure is an answer?

The answer is yes, no or unknown. Each yes or no also says what it rests on:

| Basis | Meaning |
|---|---|
| `proved` | Holds for every input, under the assumptions |
| `static` | Read from the program's code |
| `tested` | Held for every input that was tried |
| `observed` | Seen once, for example in a saved file |
| `stated` | Someone wrote it down |

Code answers rest on [assumptions](../../ttmp/2026/12/01/EPSON-001--macos-epson-et-8550-reverse-engineering-laboratory-setup/design-doc/01-binq-spec-scriptable-binary-analysis-in-javascript.md#44-assumptions).
`.why()` shows the ones used. If one is false, an answer can be wrong.

Two assumptions are about calls: what a called function may write, and whether it
keeps a pointer. If the called code is in the same file, binq checks them. If it can't,
the answer lists the call under `not_checked`. With `--strict`, such an answer becomes
`unknown`.

## How it was checked

| Check | Result |
|---|---|
| Single instructions compared with an emulator | 20,423 exact runs, 0 wrong. Another 4,479 gave "unknown" |
| Older Python scripts ported to JavaScript | 22 compared, and all 22 agree |
| Damaged copies of Epson's files | All 22 changes noticed |
| One constant changed in a copy | 25 changes in 21 scripts. Exactly the right answers followed |
| Called functions, compared with an emulator | 8,113 runs to the end on five open-source libraries, 0 wrong |
| Pointers in macOS commands, compared with Apple's tool | 1,436,163 compared, none different |

## Documents

| Document | What it covers |
|---|---|
| [Guide](../../ttmp/2026/12/01/EPSON-001--macos-epson-et-8550-reverse-engineering-laboratory-setup/reference/03-binq-guide-runnable-examples-and-results.md) | 24 examples with real results |
| [Spec](../../ttmp/2026/12/01/EPSON-001--macos-epson-et-8550-reverse-engineering-laboratory-setup/design-doc/01-binq-spec-scriptable-binary-analysis-in-javascript.md) | What binq must do, and which answers it may give |
| [Implementation design](../../ttmp/2026/12/01/EPSON-001--macos-epson-et-8550-reverse-engineering-laboratory-setup/design-doc/02-binq-implementation-design-quickjs-host-and-python-engine.md) | How QuickJS and Python work together |
| [Scripts](../../ttmp/2026/12/01/EPSON-001--macos-epson-et-8550-reverse-engineering-laboratory-setup/scripts/js) | 31 real questions about Epson's driver |
| [Diary](../../ttmp/2026/12/01/EPSON-001--macos-epson-et-8550-reverse-engineering-laboratory-setup/reference/01-diary.md) | How it was built, including mistakes. Steps 153 to 160, continued in the [binq diary](../../ttmp/2026/12/01/EPSON-001--macos-epson-et-8550-reverse-engineering-laboratory-setup/reference/04-diary-binq.md) |

The spec lists what is missing in its last section.

## Where things are

| File | Job |
|---|---|
| `js/prelude.js` | The JavaScript side of the API |
| `host.py` | Runs a script in QuickJS and controls what it may do |
| `engine.py` | Answers the questions |
| `macho.py`, `chained.py` | Read Mac program files |
| `lift_arm64.py`, `lift_x86.py` | Translate machine instructions |
| `flow.py`, `explore.py` | Follow values through a function |
| `callee.py` | Checks what a called function does with a pointer |
| `prove.py` | Checks that two formulas are equal |
| `cache.py` | Keeps answers between runs |
| `emucheck.py` | Compares the translation with an emulator |

The command line tool is [`tools/binq.py`](../binq.py). Tests are `tests/test_binq_*.py`.

## What a script may do

Scripts run in QuickJS, in a separate process with a time limit. Through binq
they can read this repository, the Mac's printer folder (`/Library/Printers`) and
Epson's apps. Anything else needs a flag:

| Flag | Allows |
|---|---|
| `--allow-read PATH`, `--allow-write PATH` | Other files |
| `--allow oracle` | Questions to Epson's own program |
| `--allow printer-status` | Asking the printer how it is |
| `--allow print` | Printing |

Other flags: `--strict` (above), and `--no-cache`. Answers are kept in `.binq-cache/`
and used again if the files, the question and binq itself are the same.

This guards against accidents. It has not been reviewed as a defense against
hostile scripts.

## Limits

- It reads Mac programs only, for arm64 and x86_64.
- It answers about one function at a time. It looks into called functions only to check
  what they do with a pointer.
- Calls into other files, such as Apple's libraries, can't be checked.
- Functions are found by name. Without names, use `.at(address)`.
- Most scripts here need Epson's Mac driver, and some need Epson Print Layout.
