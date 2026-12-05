// 13 — Where a value comes from
//
// value.origin() follows a value back: a call's result to the callee's
// returns, a member load to every store to that member (in the class's own
// methods, and, with declared types, through pointers held by other classes),
// an argument to what each caller passes. Imports end the trail ('outside').
// value.canBe(x) says whether x is one of the ends (basis static, assumption
// P1: the path can run).
//
// Input
//   $ ninq run 13-where-the-dictionary-comes-from.js --toy

const { epson } = require('./lib/epson')                // its .types() declare the three structs
const tool = bin('epson:rastertoescpII').use(epson)
const crash = evidence.ips('crash.ips').bind(tool)
const dict = crash.frame(1).arg(0)                        // CFDictionaryGetValue's first argument

report({
  value: dict.text(),
  origin: dict.origin({ depth: 3 }),
  canBeNull: dict.canBe(0),
})

/* Output of `ninq run 13-where-the-dictionary-comes-from.js --toy`
{
  "value": "load64((arg0 + 8))",
  "origin": [
    {
      "step": "value",
      "fn": "CCFDictionary::GetValue(void const*, long long*)",
      "value": "load64((arg0 + 8))"
    },
    {
      "step": "written by",
      "fn": "CRasterDataManager::FetchSettings()",
      "at": "0x12b5",
      "member": "CCFDictionary+0x8",
      "value": "result(CERCMConvertManagerFramework::SendGetFilterParameterMessage())"
    },
    {
      "step": "written by",
      "fn": "CRasterDataManager::AppendPrintSetting()",
      "at": "0x12d8",
      "member": "CCFDictionary+0x8",
      "value": "result(CFDictionaryCreateCopy())"
    },
    {
      "step": "written by",
      "fn": "CRasterDataManager::ChangePrintSetting()",
      "at": "0x1308",
      "member": "CCFDictionary+0x8",
      "value": "result(CFDictionaryCreateCopy())"
    },
    {
      "step": "returns",
      "fn": "CERCMConvertManagerFramework::SendGetFilterParameterMessage()",
      "at": "0x129c",
      "value": "one of(0, out(call through a pointer, 1))"
    },
    {
      "step": "outside",
      "fn": "CFDictionaryCreateCopy",
      "value": "the result of CFDictionaryCreateCopy, whose code is not in this file"
    },
    {
      "step": "outside",
      "fn": "CFDictionaryCreateCopy",
      "value": "the result of CFDictionaryCreateCopy, whose code is not in this file"
    },
    {
      "step": "constant",
      "fn": "CERCMConvertManagerFramework::SendGetFilterParameterMessage()",
      "value": 0
    }
  ],
  "canBeNull": {
    "answer": "yes",
    "basis": "static",
    "how": "CERCMConvertManagerFramework::SendGetFilterParameterMessage can give 0",
    "path": [
      {
        "step": "value",
        "fn": "CCFDictionary::GetValue(void const*, long long*)",
        "value": "load64((arg0 + 8))"
      },
      {
        "step": "written by",
        "fn": "CRasterDataManager::FetchSettings()",
        "at": "0x12b5",
        "member": "CCFDictionary+0x8",
        "value": "result(CERCMConvertManagerFramework::SendGetFilterParameterMessage())"
      },
      {
        "step": "written by",
… (26 more lines)
Evidence:
  report 1: observed · assumes B4, P1, T1, T2, A1–A6, A11–A14 · reads rastertoescpII
  B4: The annotations this answer used are true: 5 in rastertoescpII-34a23ced757e5aee-x86_64.json, by wesen
  P1: A path found in the code can run
  T1: In a class's methods, the first argument is that class's object (this)
  T2: Declared C types match the program: a member declared as a pointer to a class points to one
*/
