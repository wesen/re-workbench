// 07 — Parameters
//
// param.slider / choice / toggle / text / file declare inputs. `ninq params`
// lists them (for a UI to draw controls); --param name=value sets them; and
// `ninq live` keeps the script loaded and re-answers when a value changes,
// working out again only the nodes that depend on it.
//
// A parameter is a node in the plan, so it can be used inside recorded
// lambdas; use .value where plain JavaScript needs it now.
//
// Input
//   $ ninq params 07-params.js --toy
//   $ ninq run 07-params.js --toy --param version=13.50 --param minSize=40

const version = param.choice('version', ['13.50', '13.51'], { value: '13.51' })
const minSize = param.slider('minSize', { value: 20, min: 0, max: 400, step: 10, label: 'Smallest function' })
const key = param.text('key', { value: 'CopyMode' })

const tool = bin(`epson:rastertoescpII@${version.value}`)

report({
  version: version.value,
  big: tool.fns().where(f => f.size >= minSize).count(),
  readers: tool.calls(code.call('CCFDictionary::GetValue', v.any, $.key, v.any)).where(m => m.key === key).select(m => m.caller.name),
})

/* Output of `ninq params 07-params.js --toy`
[
  {
    "name": "version",
    "kind": "choice",
    "choices": [
      "13.50",
      "13.51"
    ],
    "value": "13.51"
  },
  {
    "name": "minSize",
    "kind": "slider",
    "value": 20,
    "min": 0,
    "max": 400,
    "step": 10,
    "label": "Smallest function"
  },
  {
    "name": "key",
    "kind": "text",
    "value": "CopyMode"
  }
]
Evidence:
  report 1: static · assumes A1–A6, A11–A14 · reads rastertoescpII
*/

/* Output of `ninq run 07-params.js --toy --param version=13.50 --param minSize=40`
{
  "version": "13.50",
  "big": 24,
  "readers": []
}
Evidence:
  report 1: static · assumes A1–A6, A11–A14 · reads rastertoescpII
*/
