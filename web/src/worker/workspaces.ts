// ninqlib/bench.py: Workspaces, presets. A workspace is one JavaScript file; its bench's state is written back into
// it. Kept in memory; `persist` is told about every write, and the App sends it to its disk (OPFS: REWB-003).
import { BinqError } from './protocol'
import { header } from './tools'
import { LIBS, PRESETS } from './sources'

export const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
export const GROUPS: Record<string, string> = {
  a: 'Start here', b: 'Reading code', c: 'Whole-binary questions', d: 'Types and data', e: 'Evidence and runs',
  f: 'Versions and programs', g: 'Changes', h: 'The agent', i: 'Formats (ninq/fmt)', j: 'General-purpose widgets',
}

export function presets() {
  return Object.keys(PRESETS).sort().map(file => {
    const id = file.replace(/\.js$/, '')
    const [title, about] = header(PRESETS[file])
    return { id, title: title || id, about, group: GROUPS[id.split('-')[0]] ?? 'More' }
  })
}

export function presetSource(pid: string): string {
  const src = PRESETS[`${pid}.js`]
  if (src === undefined) throw new BinqError(`There is no preset '${pid}'`, 'Presets: ' + presets().map(p => p.id).join(', '))
  return src
}

type Entry = { source: string; modified: number }

export class Workspaces {
  files = new Map<string, Entry>()                // name → script
  libs = new Map<string, string>()                // workspaces/lib/<file>.js → text (require())
  persist: ((name: string, source: string | null) => void) | null = null

  check(name: string) {
    if (!NAME.test(name || '')) throw new BinqError(`A workspace name is letters, digits, '.', '_' and '-': '${name}' isn't one`)
  }

  list() {
    return [...this.files.keys()].sort().filter(n => !n.endsWith('.proposal')).map(name => {
      const e = this.files.get(name)!
      return { name, title: header(e.source)[0] || name, modified: e.modified }
    })
  }

  exists(name: string) { this.check(name); return this.files.has(name) }

  read(name: string): string {
    this.check(name)
    const e = this.files.get(name)
    if (!e) throw new BinqError(`There is no workspace '${name}'`, 'Workspaces: ' + this.list().map(w => w.name).join(', '))
    return e.source
  }

  write(name: string, source: string) {
    this.check(name)
    this.files.set(name, { source, modified: Date.now() / 1000 })
    this.persist?.(name, source)
  }

  create(name: string, source?: string | null, preset?: string | null): string {
    if (this.exists(name)) throw new BinqError(`There is already a workspace '${name}'`)
    if (preset) source = presetSource(preset)
    if (source == null)
      source = `// ${name}\nimport { ui } from 'ninq/ui'\n\nconst notes = ui.note('Ask the agent, or edit this script.')\n\nexport default ui.bench('${name}', { notes })\n`
    this.write(name, source)
    return name
  }

  /** A new state folder: the example libraries and one workspace per preset (`ninq ui --seed all`). */
  seed() {
    for (const [file, text] of Object.entries(LIBS)) if (!this.libs.has(file)) this.libs.set(file, text)
    if (this.files.size) return
    for (const p of presets()) this.create(p.id.split('-').slice(1).join('-'), null, p.id)
  }
}
