// 08 — When a script is wrong
//
// Nodes are proxies, so a misspelled method, a value used too early, or an
// operator ninq can't record is caught where it's written, with a hint.
// attempt(fn) turns an error into data, to show several here.
//
// Input
//   $ ninq run 08-diagnostics.js --toy

const tool = bin('epson:rastertoescpII')
const skip = tool.fn('CRasterToESCP::InitializeSkipPageSettings()')

report({
  misspelled: attempt(() => skip.calees()),
  tooEarly: attempt(() => { if (skip.size > 100) return 'big' }),
  columns: attempt(() => tool.fns().select('name')),
  options: attempt(() => param.slider('n', 5)),
  pattern: attempt(() => code.call(42)),
  wrongLevel: attempt(() => skip.il('pcode').run()),
  notInFile: attempt(() => tool.fn('CRasterToESCP::Initialise').run()),
})

/* Output of `ninq run 08-diagnostics.js --toy`
{
  "misspelled": {
    "error": "Function has no 'calees'. Did you mean 'callees'?"
  },
  "tooEarly": {
    "error": "This 'if' decides now, but its value is only known when the plan runs. Use .run() to get the value first, or choose inside the plan with a ? b : c."
  },
  "columns": {
    "error": "select() takes a lambda, not a column name. To keep columns, write .pick(\"name\")"
  },
  "options": {
    "error": "param.slider('n', ...) takes its options as an object. Write param.slider('n', { value: 5 })."
  },
  "pattern": {
    "error": "code.call() needs a name as text. * matches any text, for example code.call('Set*')"
  },
  "wrongLevel": {
    "error": "IL levels has no 'pcode'. It has: asm, hlil, llil, mlil"
  },
  "notInFile": {
    "error": "No function matches 'CRasterToESCP::Initialise' in rastertoescpII Closest: CERCMConvertManagerFramework::OnInitialize(char const*), CRasterToESCP::InitializeSkipPageSettings()"
  }
}
Evidence:
  report 1: static
*/
