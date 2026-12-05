// Pick a setting and a version; see who reads it. Drive it from a UI with `ninq live`.
const key = param.choice('key', ['CopyMode', 'PageNumber', 'AutoCut'], { value: 'CopyMode' })
const version = param.choice('version', ['13.50', '13.51'], { value: '13.51' })

report(bin(`epson:rastertoescpII@${version.value}`)
  .calls(code.call('CCFDictionary::GetValue', v.any, $.key, v.any))
  .where(m => m.key === key)
  .select(m => `${m.caller.name} @ ${m.address}`))   // template literals are recorded too
