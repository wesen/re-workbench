// 17 — Watching it run
//
// debug(binary, options, d => ...) starts the program under gdb (lldb on a
// Mac) and gives the lambda a debugger. Breakpoints take matches, so they are
// written as patterns, not addresses; at a stop, s.value('key') reads a
// hole of the match the breakpoint was set on, from the registers the
// call passes it in. Everything read this way has basis 'observed'.
// Needs --allow debug. The lambda runs now (immediate mode), step by step.
//
// Input
//   $ ninq run 17-debugger.js --toy --allow debug
//   $ ninq run 17-debugger.js --toy --allow debug --param settings=true

const tool = bin('epson:rastertoescpII')
const reads = tool.fn('CRasterToESCP::InitializeSkipPageSettings()')
  .calls(code.call('CCFDictionary::GetValue', v.any, $.key, v.any))
const settings = param.toggle('settings', { value: false, label: 'Let the convert manager give the filter its settings' })

const args = settings.value ? ['epson:EPConvertManager'] : ['epson:EPConvertManager', '--no-settings']
const seen = debug(tool, { args, stdin: 'settings.txt' }, d => {
  d.breakAt(reads)
  const out = []
  for (;;) {
    const s = d.continue()
    if (s.reason !== 'breakpoint') {
      out.push({ stopped: s.reason, signal: s.signal, in: s.fn && `${s.image}: ${s.fn}`, frames: s.reason === 'signal' ? s.frames() : undefined })
      return out
    }
    const wrapper = s.arg(0)                              // the CCFDictionary
    out.push({ at: s.pc, key: s.value('key').text, ref: s.read(wrapper + 8, 8) })
  }
})

report(seen)

/* Output of `ninq run 17-debugger.js --toy --allow debug`
[
  {
    "at": "0x1383",
    "key": "CopyMode",
    "ref": "0000000000000000"
  },
  {
    "stopped": "signal",
    "signal": "SIGSEGV",
    "in": "libCoreFoundation.so: CFDictionaryGetValue",
    "frames": [
      "CFDictionaryGetValue",
      "CCFDictionary::GetValue(void const*, long long*)",
      "CRasterToESCP::InitializeSkipPageSettings()",
      "main"
    ]
  }
]
Evidence:
  report 1: static
*/

/* Output of `ninq run 17-debugger.js --toy --allow debug --param settings=true`
[
  {
    "at": "0x1383",
    "key": "CopyMode",
    "ref": "50da565555550000"
  },
  {
    "at": "0x139f",
    "key": "PageNumber",
    "ref": "50da565555550000"
  },
  {
    "at": "0x13bb",
    "key": "Collate",
    "ref": "50da565555550000"
  },
  {
    "at": "0x13d7",
    "key": "AutoCut",
    "ref": "50da565555550000"
  },
  {
    "at": "0x13f3",
    "key": "com.apple.print.PrintSettings.PMCopies",
    "ref": "50da565555550000"
  },
  {
    "at": "0x140f",
    "key": "com.apple.print.PrintSettings.PMCopyCollate",
    "ref": "50da565555550000"
  },
  {
    "stopped": "exited",
    "signal": null,
    "in": null,
    "frames": null
  }
]
Evidence:
  report 1: static
*/
