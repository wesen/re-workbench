// An agent comments every ESC/P-R setter with the setting it reads and the parameter it sets.
// The policy writes confident changes, queues unsure ones for review, and never touches a person's work.
const tool = bin('epson:ESCPLib')
const policy = {
  protect: c => c.overwrites !== null && c.overwrites.kind === 'person',
  apply: c => c.confidence >= 0.8,
  review: c => c.confidence >= 0.5,
}

report(edit(tool, { actor: { id: 'agent-7', kind: 'agent' }, policy }, b =>
  b.fns('CESCPRABWPSetting::Set*').select(f => f.name).run().map(name => {
    const key = b.fn(name).calls(code.call('CSettingManager::GetData', v.any, $.key, v.any)).first().key.run()
    const ids = b.fn(name).calls(code.call('SetESCPRParameter', v.any, $.id, v.any)).select(m => m.id).run()
    const sure = ids.length === 1 && key !== undefined
    return b.fn(name).comment(`${key} -> ESC/P-R parameter ${ids.join(', ')}`, { confidence: sure ? 0.9 : 0.6 })
  })
).map(r => `${r.status}: ${r.text}`))
