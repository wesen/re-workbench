// 03 — Questions about the whole file
//
// binq answers questions about one function at a time. ninq adds an index of
// the whole file (a linear sweep with Capstone): every call, every reference
// to a string or a global, and the call graph.
//   bin.calls(p)       every call in the file that matches a pattern
//   bin.refs(x)        every reference to a symbol, an address or a string
//   fn.callers()       who calls a function (direct calls and tail jumps)
//   bin.callgraph()    .from(...).to(...).paths() and .edges()
//
// Input
//   $ ninq run 03-whole-binary.js --toy

const tool = bin('epson:rastertoescpII')

report({
  dictionaryReads: tool.calls(code.call('CFDictionaryGetValue')).select(m => ({ in: m.caller.name, at: m.address })),
  copyModeText: tool.refs(v.text('CopyMode')),
  whoCallsGetValue: tool.fn('CCFDictionary::GetValue(void const*, long long*)').callers().select(r => r.fn).unique(),
  pathFromMain: tool.callgraph().from('main').to('CCFDictionary::GetValue*').paths({ max: 2 }),
})

/* Output of `ninq run 03-whole-binary.js --toy`
{
  "dictionaryReads": [
    {
      "in": "CCFDictionary::GetValue(void const*, long long*)",
      "at": "0x120d"
    },
    {
      "in": "CSettingManager::GetData(char const*, int*)",
      "at": "0x147c"
    }
  ],
  "copyModeText": [
    {
      "fn": "CRasterToESCP::InitializeSkipPageSettings()",
      "at": "0x1375",
      "to": "0x2020",
      "kind": "code"
    }
  ],
  "whoCallsGetValue": [
    "CRasterToESCP::InitializeSkipPageSettings()"
  ],
  "pathFromMain": [
    [
      "main",
      "CRasterToESCP::PrintOut()",
      "CRasterToESCP::InitializeSkipPageSettings()",
      "CCFDictionary::GetValue(void const*, long long*)"
    ]
  ]
}
Evidence:
  report 1: static · assumes A1–A6, A11–A14 · reads rastertoescpII
*/
