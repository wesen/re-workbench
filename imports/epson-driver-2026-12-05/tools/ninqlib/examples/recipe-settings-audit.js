// Every setting the filter reads, and who in the convert manager writes it.
const { epson } = require('./lib/epson')
const tool = bin('epson:rastertoescpII').use(epson)
const conv = bin('epson:EPConvertManager').use(epson)

const reads = tool.calls(code.call('CCFDictionary::GetValue', v.any, $.key, v.any))
  .select(m => ({ key: m.key, reader: m.caller.name }))
const writes = conv.calls(code.call('CCFMutableDictionary::SetValue', v.any, $.key, $.value))
  .select(m => ({ key: m.key, writer: m.caller.name, value: m.value.text() }))

report({ reads, writes })
