// The Epson fragment used by examples 09–25 (example 09 shows how one is built).
//
// Its methods are words for the driver's own idioms: settings read from a
// CCFDictionary wrapper, settings stored into a CCFMutableDictionary, and
// ESC/P-R parameters set by number.

const entry = key => v.out(code.call('CCFDictionary::GetValue', v.any, key, v.any), 2)
const read = code.call('CCFDictionary::GetValue', v.any, $.key, v.any)
const store = code.call('CCFMutableDictionary::SetValue', v.any, $.key, $.value)

const epson = fragment('epson', { entry, read, store })
  .extend('Function', parts => ({
    // the keys a function reads, in code order
    reads: f => f.calls(parts.read).select(m => m.key),
    // what a function stores, as {key, value}
    stores: f => f.calls(parts.store).select(m => ({ key: m.key, value: m.value.text() })),
  }))
  .extend('Binary', parts => ({
    // every function that reads a key
    keyReaders: (b, key) => b.calls(code.call('CCFDictionary::GetValue', v.any, key, v.any)).select(m => m.caller).unique(),
  }))
  // C layouts, as far as they're known
  .types(`
    struct CCFDictionary { void *vtable; CFDictionaryRef ref; };
    struct CERCMConvertManagerFramework { void *send; };
    struct CRasterDataManager { struct CCFDictionary *setting; struct CERCMConvertManagerFramework *framework; };
  `)
  // how a settings read looks in listings
  .idiom(code.call('CCFDictionary::GetValue', $.dict, $.key, $.out), m => `${m.out} <- ${m.dict}[${m.key}]`)

// The ESC/P-R 'setb' command, worked out from the setters in the code:
// each CESCPRABWPSetting::Set*() passes a key and a parameter number to
// SetESCPRParameter; the number is the byte offset of a 32-bit field.
// This runs the query now (.run()) and builds the codec in JavaScript.
function deriveSetb(b) {
  const sets = b.fns('CESCPRABWPSetting::Set*')
    .flatMap(f => f.calls(code.call('SetESCPRParameter', v.any, $.id, v.any)))
    .select(m => ({ setter: m.caller.name, id: m.id }))
    .run()
  const keys = b.fns('CESCPRABWPSetting::Set*')
    .flatMap(f => f.calls(code.call('CSettingManager::GetData', v.any, $.key, v.any)))
    .select(m => ({ setter: m.caller.name, key: m.key }))
    .run()
  const byOffset = {}
  for (const s of sets) {
    const key = (keys.find(k => k.setter === s.setter) || {}).key
    ;(byOffset[s.id] = byOffset[s.id] || []).push({ setter: s.setter, key })
  }
  const offsets = Object.keys(byOffset).map(Number).sort((a, b) => a - b)
  const conflicts = offsets.filter(o => byOffset[o].length > 1).map(o => ({ offset: o, setters: byOffset[o].map(x => x.setter) }))
  const fields = {}
  let at = 10
  for (const o of offsets) {
    for (let i = at; i < o; i++) fields[`unused${i}`] = codec.u8()
    fields[byOffset[o][0].key] = codec.i32be()
    at = o + 4
  }
  return {
    fields: offsets.map(o => ({ offset: o, key: byOffset[o][0].key, setters: byOffset[o].length })),
    conflicts,
    codec: codec.command('q', 'setb', fields),
    stated: 'Offsets are SetESCPRParameter ids; the command header (10 bytes) comes before the first field',
  }
}

module.exports = { epson, entry, deriveSetb }
