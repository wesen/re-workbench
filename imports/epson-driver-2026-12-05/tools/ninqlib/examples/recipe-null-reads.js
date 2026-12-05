// Every CFDictionaryGetValue in the filter: can its dictionary be NULL?
const { epson } = require('./lib/epson')       // declares the structs, so origin() can follow pointer members
const tool = bin('epson:rastertoescpII').use(epson)

report(tool.calls(code.call('CFDictionaryGetValue', $.dict, $.key)).select(m => ({
  in: m.caller.name,
  dict: m.dict.text(),
  canBeNull: m.dict.canBe(0),
})))
