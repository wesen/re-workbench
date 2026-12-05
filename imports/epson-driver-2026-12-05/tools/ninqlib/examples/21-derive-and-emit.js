// 21 — Derive a byte layout from the code, then emit it
//
// lib/epson.js's deriveSetb() asks which setting each CESCPRABWPSetting
// setter reads and which ESC/P-R parameter number it sets, then builds a
// binq codec in JavaScript (immediate mode: .run(), then plain code).
// emit.python / emit.c write the layout for the Linux driver; a conflict (two
// setters, one number) is reported rather than guessed.
//
// Input
//   $ ninq run 21-derive-and-emit.js --toy
//   $ ninq run 21-derive-and-emit.js --toy --apply --allow-write out

const { deriveSetb } = require('./lib/epson')
const derived = deriveSetb(bin('epson:ESCPLib'))
const setb = derived.codec

report({
  fields: derived.fields.map(f => `${f.offset}: ${f.key}${f.setters > 1 ? ' (+1 more)' : ''}`),
  conflicts: derived.conflicts,
  sample: setb.encode({ ABWPGamma: 220, ABWPContrast: 10 }).hex(),
  files: [
    emit.python('out/abwp_setb.py', setb, { name: 'setb' }),
    emit.c('out/abwp_setb.h', setb, { name: 'setb' }),
  ],
})

/* Output of `ninq run 21-derive-and-emit.js --toy`
{
  "fields": [
    "10: ABWPCircleX",
    "14: ABWPCircleY",
    "18: ABWPGamma",
    "22: ABWPBrightness",
    "26: ABWPContrast",
    "30: ABWPShadowTonality",
    "34: ABWPHighlightTonality",
    "38: ABWPMaxOpticalDensity",
    "42: ABWPHighlightPointShift (+1 more)"
  ],
  "conflicts": [
    {
      "offset": 42,
      "setters": [
        "CESCPRABWPSetting::SetHighlightPointShift()",
        "CESCPRABWPSetting::SetObjectDistinction()"
      ]
    }
  ],
  "sample": "1b7124000000736574620000000000000000000000dc000000000000000a00000000000000000000000000000000",
  "files": [
    {
      "action": "emit.python",
      "path": "out/abwp_setb.py",
      "bytes": 1648,
      "sha256": "26cef3acd7363b67ea559cf4aa6396a69f7bf2db4b4958c5f94f74f654d9d555",
      "status": "would write"
    },
    {
      "action": "emit.c",
      "path": "out/abwp_setb.h",
      "bytes": 852,
      "sha256": "8bcf2d70ec94e2d26151eef4fec4d2399c1fe3d239a6cdec657cf116f152518c",
      "status": "would write"
    }
  ]
}
Evidence:
  report 1: static · may differ next run
Nothing was changed. Run with --apply to do the 2 actions that would happen.
*/

/* Output of `ninq run 21-derive-and-emit.js --toy --apply --allow-write out`
{
  "fields": [
    "10: ABWPCircleX",
    "14: ABWPCircleY",
    "18: ABWPGamma",
    "22: ABWPBrightness",
    "26: ABWPContrast",
    "30: ABWPShadowTonality",
    "34: ABWPHighlightTonality",
    "38: ABWPMaxOpticalDensity",
    "42: ABWPHighlightPointShift (+1 more)"
  ],
  "conflicts": [
    {
      "offset": 42,
      "setters": [
        "CESCPRABWPSetting::SetHighlightPointShift()",
        "CESCPRABWPSetting::SetObjectDistinction()"
      ]
    }
  ],
  "sample": "1b7124000000736574620000000000000000000000dc000000000000000a00000000000000000000000000000000",
  "files": [
    {
      "action": "emit.python",
      "path": "out/abwp_setb.py",
      "bytes": 1648,
      "sha256": "26cef3acd7363b67ea559cf4aa6396a69f7bf2db4b4958c5f94f74f654d9d555",
      "status": "written"
    },
    {
      "action": "emit.c",
      "path": "out/abwp_setb.h",
      "bytes": 852,
      "sha256": "8bcf2d70ec94e2d26151eef4fec4d2399c1fe3d239a6cdec657cf116f152518c",
      "status": "written"
    }
  ]
}
Evidence:
  report 1: static · may differ next run
*/
