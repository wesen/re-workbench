// 10 — C types
//
// types.declare(c) parses C (pycparser, LP64 layouts) and can be used at once
// in this run: in patterns (v.field(base, 'Struct.member')), in fieldRefs (every
// access to a member), and to read data (data.as). The declaration is also an
// annotation: report it with --apply to keep it in the layer (11).
//
// Input
//   $ ninq run 10-types.js --toy

const tool = bin('epson:rastertoescpII')
tool.types.declare(`
  struct CCFDictionary { void *vtable; CFDictionaryRef ref; };
  struct CRasterToESCP { char pad[0x28]; struct CRasterDataManager *data; int skip; };
`)

report({
  layout: tool.types.get('CRasterToESCP'),
  // the dictionary inside the wrapper, as a pattern
  refReads: tool.calls(code.call('CFDictionaryGetValue', v.field(v.arg(0), 'CCFDictionary.ref'), v.any))
    .select(m => ({ in: m.caller.name, at: m.address })),
  // every access to CRasterToESCP.skip (methods of CRasterToESCP, this = arg 0)
  skipField: tool.fieldRefs('CRasterToESCP', 'skip'),
})

/* Output of `ninq run 10-types.js --toy`
{
  "layout": {
    "name": "CRasterToESCP",
    "size": 56,
    "fields": [
      {
        "name": "pad",
        "offset": 0,
        "size": 40,
        "type": "char[40]"
      },
      {
        "name": "data",
        "offset": 40,
        "size": 8,
        "type": "struct CRasterDataManager *"
      },
      {
        "name": "skip",
        "offset": 48,
        "size": 4,
        "type": "int"
      }
    ]
  },
  "refReads": [
    {
      "in": "CCFDictionary::GetValue(void const*, long long*)",
      "at": "0x120d"
    }
  ],
  "skipField": [
    {
      "fn": "CRasterToESCP::InitializeSkipPageSettings()",
      "at": "0x1426",
      "kind": "write",
      "value": "((((out(CCFDictionary::GetValue(\"PageNumber\"), 2) + out(CCFDictionary::GetValue(\"CopyMode\"), 2)) + out(CCFDictionary::GetValue(\"Collate\"), 2)) + out(CCFDictionary::GetValue(\"AutoCut\"), 2)) + out(CCFDictionary::GetValue(\"com.apple.print.PrintSettings.PMCopies\"), 2)) + out(CCFDictionary::GetValue(\"com.apple.print.PrintSettings.PMCopyCollate\"), 2)"
    }
  ]
}
Evidence:
  report 1: static · assumes T1, A1–A6, A11–A14 · reads rastertoescpII
  T1: In the methods of CRasterToESCP, the first argument is a CRasterToESCP (this)
*/
