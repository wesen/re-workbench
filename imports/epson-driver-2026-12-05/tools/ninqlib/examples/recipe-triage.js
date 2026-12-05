// One crash report in, a short answer out: where, which setting, and why it was NULL.
const { epson } = require('./lib/epson')
const tool = bin('epson:rastertoescpII').use(epson)
const crash = evidence.ips(param.file('report', { value: 'crash.ips' }).value).bind(tool)

const read = crash.frame(2).match(code.call('CCFDictionary::GetValue', v.any, $.key, v.any))
const dict = crash.frame(1).arg(0)

report({
  signal: crash.exception().pick('type'),
  stack: crash.thread('crashed').frames().limit(4).select(f => f.fn),
  line: crash.frame(2).hlil,
  setting: read.key,
  nullHere: crash.thread('crashed').regs().pick('rdi') === 0,
  nullBecause: dict.canBe(0).pick('how'),
})
