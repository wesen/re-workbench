// Reference for the goja probe: the same acorn.js + rewrite.js in Node (V8), over every recorded preset's script.
// Usage: node rewrite-node.mjs <re-workbench checkout> <goja-rewrites.json>
import { readFileSync, readdirSync } from 'node:fs'
import vm from 'node:vm'
const [repo, gojaFile] = process.argv.slice(2)
const tools = `${repo}/imports/epson-driver-2026-12-05/tools/ninqlib/js`
const ctx = vm.createContext({})
vm.runInContext('globalThis.globalThis = globalThis', ctx)
for (const f of ['vendor/acorn.js', 'rewrite.js']) vm.runInContext(readFileSync(`${tools}/${f}`, 'utf8'), ctx, { filename: f })
const goja = JSON.parse(readFileSync(gojaFile, 'utf8'))
let same = 0, differ = []
for (const f of readdirSync(`${repo}/golden/ws`).filter(f => f.endsWith('.json')).sort()) {
  const name = f.slice(0, -5)
  const script = JSON.parse(readFileSync(`${repo}/golden/ws/${f}`, 'utf8')).full.script
  const out = ctx.__ninq_rewrite(script)
  if (out === goja[name]) same++; else differ.push(name)
}
console.log(`rewrites identical in goja and V8: ${same}; different: ${differ.length} ${differ.join(' ')}`)
