// 09 — Fragments: your own words, on any part
//
// A fragment bundles swappable parts (patterns) and new methods for a kind of
// node (Function, Binary, Match, Rows…). Methods can't replace built-in ones,
// and two fragments that define the same name are reported where they meet.
// ninq adds three things a fragment can carry:
//   .types(c)      C declarations, declared when a binary uses the fragment
//   .idiom(p, fn)  how a matched call reads in listings (fn is a live lambda
//                  that gets the holes as text)
//   .link(p)       a call that turns a name into a function pointer, like
//                  dlsym (used by projects, 15)
// lib/epson.js is the fragment the later examples use.
//
// Input
//   $ ninq run 09-fragments.js --toy

const cf = fragment('cf', { get: code.call('CFDictionaryGetValue', $.dict, $.key) })
  .extend('Function', parts => ({
    dictReads: f => f.calls(parts.get).select(m => ({ dict: m.dict.text(), key: m.key.text() })),
  }))

const { epson } = require('./lib/epson')
const tool = bin('epson:rastertoescpII').use(cf, epson)
const conv = bin('epson:EPConvertManager').use(epson)
const skip = tool.fn('CRasterToESCP::InitializeSkipPageSettings()')

report({
  wrapper: tool.fn('CCFDictionary::GetValue(void const*, long long*)').dictReads(),
  reads: skip.reads(),
  readers: tool.keyReaders('CopyMode').select(f => f.name),
  producer: conv.fn('CERCMCopyMode::OnConvertCopySetting()').stores().select(s => s.key),
  idiom: skip.il('hlil').where(r => r.text.includes('<-')).first(),
  conflict: attempt(() => tool.use(fragment('mine').extend('Function', { reads: f => f.strings() }))),
})

/* Output of `ninq run 09-fragments.js --toy`
{
  "wrapper": [
    {
      "dict": "load64((arg0 + 8))",
      "key": "arg1"
    }
  ],
  "reads": [
    "CopyMode",
    "PageNumber",
    "Collate",
    "AutoCut",
    "com.apple.print.PrintSettings.PMCopies",
    "com.apple.print.PrintSettings.PMCopyCollate"
  ],
  "readers": [
    "CRasterToESCP::InitializeSkipPageSettings()"
  ],
  "producer": [
    "CopyMode"
  ],
  "idiom": {
    "address": "0x1383",
    "text": "    &var_40 <- result(CRasterDataManager::GetPrintSetting())[\"CopyMode\"];"
  },
  "conflict": {
    "error": "Fragments 'epson' and 'mine' both define Function.reads(). Rename one, or use only one of them here."
  }
}
Evidence:
  report 1: static · assumes A1–A6, A11–A14 · reads libEPConvertManager.so, rastertoescpII
*/
