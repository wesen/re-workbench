// 15 — Several binaries as one program
//
// project('epson:driver') opens the filter and the convert manager together.
// The filter fetches SendMessageToConvertManager with dlsym and keeps the
// pointer in a member; ninq records that as a link (assumption L1: a pointer
// stored from a by-name lookup is that function), so the call graph crosses
// files. Virtual calls go to every class's method in that slot (V1).
//
// Input
//   $ ninq run 15-project.js --toy

const driver = project('epson:driver')

report({
  binaries: driver.binaries(),
  links: driver.links(),
  path: driver.callgraph().from('CRasterToESCP::PrintOut()').to('CERCMGetFilterParameter::OnOperation*').paths({ max: 1 }),
  send: driver.bin('rastertoescpII').fn('CERCMConvertManagerFramework::SendGetFilterParameterMessage()').calls().first().target,
})

/* Output of `ninq run 15-project.js --toy`
{
  "binaries": [
    {
      "name": "rastertoescpII",
      "file": "rastertoescpII",
      "arch": "x86_64",
      "functions": 29
    },
    {
      "name": "EPConvertManager",
      "file": "libEPConvertManager.so",
      "arch": "x86_64",
      "functions": 18
    }
  ],
  "links": [
    {
      "binary": "rastertoescpII",
      "member": "CERCMConvertManagerFramework+0x0",
      "name": "SendMessageToConvertManager",
      "resolved": true
    }
  ],
  "path": [
    [
      "rastertoescpII:CRasterToESCP::PrintOut()",
      "rastertoescpII:CRasterDataManager::FetchSettings()",
      "rastertoescpII:CERCMConvertManagerFramework::SendGetFilterParameterMessage()",
      "libEPConvertManager.so:SendMessageToConvertManager [link]",
      "libEPConvertManager.so:CERCMGetFilterParameter::OnOperation(void*) [virtual]"
    ]
  ],
  "send": {
    "answer": "yes",
    "basis": "static",
    "fn": "SendMessageToConvertManager",
    "binary": "libEPConvertManager.so",
    "address": "0x12b0",
    "assumptions": [
      "L1"
    ]
  }
}
Evidence:
  report 1: static · assumes B4, L1, V1, A1–A6, A11–A14 · reads libEPConvertManager.so, rastertoescpII
  B4: The annotations this answer used are true: 5 in rastertoescpII-34a23ced757e5aee-x86_64.json, by wesen
  L1: A call through a member that holds a pointer fetched by name goes to the export with that name
  V1: A virtual call can reach the method in its slot of any class in the same file
*/
