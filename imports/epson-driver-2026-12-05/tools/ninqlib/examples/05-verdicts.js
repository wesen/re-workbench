// 05 — Verdicts: yes, no or unknown, and on what basis
//
// Some questions have a yes/no answer with a basis (static < proved) and the
// assumptions it took. fn.never(p) asks whether a function can reach a call;
// {through: true} follows the functions it calls, and says 'unknown' when a
// call through a pointer is in the way.
//
// Input
//   $ ninq run 05-verdicts.js --toy

const tool = bin('epson:rastertoescpII')
const skip = tool.fn('CRasterToESCP::InitializeSkipPageSettings()')
const create = tool.fn('CRasterDataManager::CreatePrintSetting()')

report({
  skipNeverWrites: skip.never(code.call('CFDictionarySetValue')),
  skipNeverReads: skip.never(code.call('CFDictionaryGetValue'), { through: true }),
  createNeverReads: create.never(code.call('CFDictionaryGetValue'), { through: true }),
})

/* Output of `ninq run 05-verdicts.js --toy`
{
  "skipNeverWrites": {
    "answer": "yes",
    "basis": "static"
  },
  "skipNeverReads": {
    "answer": "no",
    "basis": "static",
    "why": "CCFDictionary::GetValue(void const*, long long*) calls CFDictionaryGetValue at 0x120d",
    "checked": "2 functions"
  },
  "createNeverReads": {
    "answer": "unknown",
    "why": "a call through a pointer was not followed: 0x1291",
    "checked": "2 functions",
    "next": "a project can follow pointers fetched by name (project(...).callgraph())"
  }
}
Evidence:
  report 1: static · assumes A1–A6, A11–A14 · reads rastertoescpII
*/
