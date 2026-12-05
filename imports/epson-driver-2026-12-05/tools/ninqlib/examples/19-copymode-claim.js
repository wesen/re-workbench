// 19 — A claim, with its steps and their evidence
//
// claim(text) collects steps: each is an answer (from code, a crash report,
// a document, a person) with what it should be. The claim's strength is its
// weakest step; missing steps are listed, so the claim says what would make
// it stronger.
//
// Input
//   $ ninq run 19-copymode-claim.js --toy

const { epson } = require('./lib/epson')
const version = param.choice('version', ['13.50', '13.51'], { value: '13.51' })
const tool = bin(`epson:rastertoescpII@${version.value}`).use(epson)
const conv = bin(`epson:EPConvertManager@${version.value}`).use(epson)
const first = tool.fn('CRasterToESCP::InitializeSkipPageSettings()').calls(code.call('CCFDictionary::GetValue', v.any, $.key, v.any)).first()
const crash = evidence.ips('crash.ips').bind(tool)

const c = claim(`In ${version.value}, the filter crashes at its first settings read (CopyMode) when the convert manager gives it no settings`)
  .step('the first read is CopyMode', first.key, { expect: 'CopyMode' })
  .step('the crashed frame is that read', crash.frame(2).call === first.address, { expect: true })
  .step('the fault is at address 0', crash.exception().pick('address'), { expect: '0x0' })
  .step('the dictionary can be NULL', crash.frame(1).arg(0).canBe(0))
  .step('the convert manager writes CopyMode itself', conv.fn('CERCMCopyMode::OnConvertCopySetting()').stores().select(s => s.key), { expect: ['CopyMode'] })
  .missing('the same crash with the real driver, reported by macOS')

report(c)

/* Output of `ninq run 19-copymode-claim.js --toy`
{
  "claim": "In 13.51, the filter crashes at its first settings read (CopyMode) when the convert manager gives it no settings",
  "answer": "yes",
  "strength": "observed",
  "steps": [
    {
      "step": "the first read is CopyMode",
      "answer": "yes",
      "basis": "static",
      "value": "CopyMode"
    },
    {
      "step": "the crashed frame is that read",
      "answer": "yes",
      "basis": "observed",
      "value": true
    },
    {
      "step": "the fault is at address 0",
      "answer": "yes",
      "basis": "observed",
      "value": "0x0"
    },
    {
      "step": "the dictionary can be NULL",
      "answer": "yes",
      "basis": "static",
      "how": "CERCMConvertManagerFramework::SendGetFilterParameterMessage can give 0"
    },
    {
      "step": "the convert manager writes CopyMode itself",
      "answer": "yes",
      "basis": "static",
      "value": [
        "CopyMode"
      ]
    }
  ],
  "missing": [
    "the same crash with the real driver, reported by macOS"
  ]
}
Evidence:
  report 1: observed · assumes B4, P1, T1, T2, A1–A6, A11–A14 · reads libEPConvertManager.so, rastertoescpII
  B4: The annotations this answer used are true: 15 in rastertoescpII-34a23ced757e5aee-x86_64.json, by agent-7, wesen
  P1: A path found in the code can run
  T1: In a class's methods, the first argument is that class's object (this)
  T2: Declared C types match the program: a member declared as a pointer to a class points to one
*/
