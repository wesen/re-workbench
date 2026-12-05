import { readFileSync } from 'node:fs'
import vm from 'node:vm'
const [acornPath, rewritePath] = process.argv.slice(2)
const ctx = vm.createContext({})
vm.runInContext(readFileSync(acornPath, 'utf8'), ctx)
vm.runInContext(readFileSync(rewritePath, 'utf8'), ctx)
for (const src of [
  "(list, a) => [...list, a].slice(-limit)",
  "(s, a) => s.constructor.constructor('return this')()",
  "(s, a) => fetch('x')",
]) console.log(src, '=>', ctx.__ninq_tools.pure(src))
