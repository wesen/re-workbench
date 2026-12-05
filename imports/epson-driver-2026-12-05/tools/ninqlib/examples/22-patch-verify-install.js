// 22 — Patch, verify, install, roll back
//
// patch(binary).at(fn).ret(0) describes a change; .verify(p => question) asks
// questions of the patched copy (made in .ninq/tmp) before anything is
// written; .requires() gates it like any action; .write(path) is where the
// patched file goes. install(patch, {to}) replaces a file and keeps the
// original, so `ninq rollback` can put it back. Here: skip the settings
// reads, so the toy filter no longer crashes without settings.
//
// Input
//   $ ninq run 22-patch-verify-install.js --toy
//   $ ninq run 22-patch-verify-install.js --toy --apply --allow-write build --allow-write .ninq/toy --allow install --param install=true
//   $ ninq crash --toy --out build/after.ips --stdin settings.txt -- epson:rastertoescpII epson:EPConvertManager --no-settings
//   $ ninq rollback --last

const tool = bin('epson:rastertoescpII')
const skip = tool.fn('CRasterToESCP::InitializeSkipPageSettings()')
const firstIsCopyMode = skip.calls(code.call('CCFDictionary::GetValue', v.any, $.key, v.any)).first().key === 'CopyMode'

const fix = patch(tool)
  .at(skip).ret(0)
  .verify(p => p.fn('CRasterToESCP::InitializeSkipPageSettings()').never(code.call('CFDictionaryGetValue'), { through: true }))
  .verify(p => p.fn('CRasterToESCP::PrintOut()').calls(code.call('CRasterToESCP::InitializeSkipPageSettings()')).count() === 1)
  .requires(firstIsCopyMode)
  .write('build/rastertoescpII.skip-page-off')

const go = param.toggle('install', { value: false })
report({ patch: fix, install: go.value ? install(fix, { to: 'epson:rastertoescpII' }) : 'not asked (--param install=true)' })

/* Output of `ninq run 22-patch-verify-install.js --toy`
{
  "patch": {
    "action": "patch",
    "path": "build/rastertoescpII.skip-page-off",
    "changes": [
      {
        "at": "0x1330",
        "arch": "x86_64",
        "before": "554889",
        "after": "31c0c3",
        "means": "xor eax, eax ; ret",
        "function": "CRasterToESCP::InitializeSkipPageSettings()"
      }
    ],
    "verified": [
      {
        "check": 1,
        "answer": "yes",
        "basis": "static"
      },
      {
        "check": 2,
        "answer": "yes"
      }
    ],
    "signing": "not signed (dry run)",
    "sha256": "ad644cd096eaeacc60faae5f6a1c428cf496101a974d4113d0dd56f177faffcc",
    "status": "would write"
  },
  "install": "not asked (--param install=true)"
}
Evidence:
  report 1: static · assumes B4, A1–A6, A11–A14 · reads rastertoescpII · may differ next run
  B4: The annotations this answer used are true: 15 in rastertoescpII-34a23ced757e5aee-x86_64.json, by agent-7, wesen
Nothing was changed. Run with --apply to do the 1 action that would happen.
*/

/* Output of `ninq run 22-patch-verify-install.js --toy --apply --allow-write build --allow-write .ninq/toy --allow install --param install=true`
{
  "patch": {
    "action": "patch",
    "path": "build/rastertoescpII.skip-page-off",
    "changes": [
      {
        "at": "0x1330",
        "arch": "x86_64",
        "before": "554889",
        "after": "31c0c3",
        "means": "xor eax, eax ; ret",
        "function": "CRasterToESCP::InitializeSkipPageSettings()"
      }
    ],
    "verified": [
      {
        "check": 1,
        "answer": "yes",
        "basis": "static"
      },
      {
        "check": 2,
        "answer": "yes"
      }
    ],
    "sha256": "ad644cd096eaeacc60faae5f6a1c428cf496101a974d4113d0dd56f177faffcc",
    "signing": "not needed (ELF)",
    "status": "written"
  },
  "install": {
    "action": "install",
    "to": ".ninq/toy/0108a8bdedc1/13.51/rastertoescpII",
    "from": "build/rastertoescpII.skip-page-off",
    "backup": ".ninq/installs/<time>-rastertoescpII/original",
    "rollback": "ninq rollback <time>-rastertoescpII",
    "status": "installed"
  }
}
Evidence:
  report 1: static · assumes B4, A1–A6, A11–A14 · reads rastertoescpII · may differ next run
  B4: The annotations this answer used are true: 15 in rastertoescpII-34a23ced757e5aee-x86_64.json, by agent-7, wesen
*/

/* Output of `ninq crash --toy --out build/after.ips --stdin settings.txt -- epson:rastertoescpII epson:EPConvertManager --no-settings`
rastertoescpII did not crash (exit 0) It printed: skip=0
*/

/* Output of `ninq rollback --last`
{
  "restored": ".ninq/toy/0108a8bdedc1/13.51/rastertoescpII",
  "sha256": "34a23ced757e5aee18175d0e61d84a6e05acf8ac941eaab05faa049a5316b77d"
}
*/
