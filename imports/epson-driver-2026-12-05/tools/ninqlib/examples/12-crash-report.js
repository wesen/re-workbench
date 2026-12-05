// 12 — A crash report, joined to the code
//
// `ninq crash` runs a program under gdb and writes a crash report in the shape
// of a macOS .ips file (images with their load addresses, frames as image +
// offset, registers, the exception). evidence.ips() reads either kind. bind()
// joins the report's images to binaries (checking build ids and hashes), so
// frames become functions, call instructions and listing lines, with basis
// 'observed'.
//
// Input
//   $ ninq crash --toy --out crash.ips --stdin settings.txt -- epson:rastertoescpII epson:EPConvertManager --no-settings
//   $ ninq run 12-crash-report.js --toy

const tool = bin('epson:rastertoescpII')
const crash = evidence.ips('crash.ips').bind(tool)
const frame = crash.frame(2)

report({
  exception: crash.exception(),
  frames: crash.thread('crashed').frames(),
  line: frame.hlil,
  read: frame.match(code.call('CCFDictionary::GetValue', v.any, $.key, v.any)).key,
  registers: crash.thread('crashed').regs().pick('rdi'),
})

/* Output of `ninq crash --toy --out crash.ips --stdin settings.txt -- epson:rastertoescpII epson:EPConvertManager --no-settings`
{
  "report": "crash.ips",
  "signal": "SIGSEGV",
  "frames": 4
}
*/

/* Output of `ninq run 12-crash-report.js --toy`
{
  "exception": {
    "type": "SIGSEGV",
    "signal": "SIGSEGV",
    "address": "0x0"
  },
  "frames": [
    {
      "n": 0,
      "image": "libCoreFoundation.so",
      "fn": "CFDictionaryGetValue"
    },
    {
      "n": 1,
      "image": "rastertoescpII",
      "fn": "CCFDictionary::GetValue(void const*, long long*)",
      "call": "0x120d",
      "returnAddress": "0x1212",
      "insn": "call 0x1040"
    },
    {
      "n": 2,
      "image": "rastertoescpII",
      "fn": "CRasterToESCP::InitializeSkipPageSettings()",
      "call": "0x1383",
      "returnAddress": "0x1388",
      "insn": "call 0x1200"
    },
    {
      "n": 3,
      "image": "rastertoescpII",
      "fn": "main",
      "call": "0x19c2",
      "returnAddress": "0x19c7",
      "insn": "call 0x1430"
    }
  ],
  "line": "CCFDictionary::GetValue(result(CRasterDataManager::GetPrintSetting()), \"CopyMode\", copyMode);",
  "read": "CopyMode",
  "registers": 0
}
Evidence:
  report 1: observed · assumes B4, A1–A6, A11–A14 · reads rastertoescpII
  B4: The annotations this answer used are true: 5 in rastertoescpII-34a23ced757e5aee-x86_64.json, by wesen
*/
