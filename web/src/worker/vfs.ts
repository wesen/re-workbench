// The worker's file system: absolute paths → bytes, all in memory, read synchronously (the door is synchronous).
// The bundle (demos, the toy driver, fixtures; golden/bundle/) lives under STATE at the same relative paths as in
// the original's state folder, so paths in answers match the recordings ('<state>/ui/fixtures/…').
// Later: files the person drops or picks (/files/…). Workspaces are kept apart from the VFS (disk.ts, REWB-003).
import { BinqError } from './protocol'

export const STATE = '/ninq-state'

/** The names binqlib/epson.py knows. Without a swap (the toy driver) they name macOS paths that are not here. */
export const EPSON_FILES = ['ESCPLib', 'EPConvertManager', 'EPIJOpener', 'rastertoescpII', 'PICCommon', 'PIC3', 'NativeEngine',
  'ECXVp', 'ppd', 'ticket', 'machine', 'PrinterInfo']

type File = { data: Uint8Array; mtime: number }

export function normalizePath(path: string, cwd = '/'): string {
  const parts: string[] = []
  for (const p of (path.startsWith('/') ? path : cwd + '/' + path).split('/')) {
    if (!p || p === '.') continue
    if (p === '..') parts.pop()
    else parts.push(p)
  }
  return '/' + parts.join('/')
}

function globRegex(pattern: string): RegExp {
  let re = ''
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]
    if (c === '*') re += '[^/]*'
    else if (c === '?') re += '[^/]'
    else if (c === '[') {
      const end = pattern.indexOf(']', i + 1)
      if (end < 0) { re += '\\['; continue }
      let cls = pattern.slice(i + 1, end)
      if (cls.startsWith('!')) cls = '^' + cls.slice(1)
      re += '[' + cls.replace(/\\/g, '\\\\') + ']'
      i = end
    } else re += c.replace(/[.+^${}()|\\]/g, '\\$&')
  }
  return new RegExp('^' + re + '$')
}

/** Folders of the machine the recordings were made on that its runs could read (tools/golden/record.py: 'read').
 *  The browser has none of their files: a bench that reads one is replayed. */
export const MACHINE_ROOTS = ['/usr/bin', '/usr/lib', '/lib', '/usr/lib64', '/usr/libexec', '/bin', '/sbin', '/lib64']
export const onMachine = (path: string) => { const p = normalizePath(path); return MACHINE_ROOTS.some(r => p === r || p.startsWith(r + '/')) }

/** What a refused read says in the browser: the original's hint (--allow-read PATH) names a flag the page cannot take. */
export const READABLE = `The browser reads the bundle in ${STATE} (ui/fixtures/…, demos/…; a relative path starts there) and demo:NAME files.`

export class Vfs {
  files = new Map<string, File>()
  demos: Record<string, string> = {}            // 'demo:proto' → absolute path
  swaps: Record<string, string> = {}            // 'rastertoescpII@13.51' or 'rastertoescpII' → absolute path
  readRoots: string[] = [STATE]

  put(path: string, data: Uint8Array, mtime = Date.now() / 1000) {
    this.files.set(normalizePath(path), { data, mtime })
  }

  isFile(path: string) { return this.files.has(normalizePath(path)) }

  stat(path: string): { size: number; mtime: number } | null {
    const f = this.files.get(normalizePath(path))
    return f ? { size: f.data.length, mtime: f.mtime } : null
  }

  read(path: string): Uint8Array {
    const f = this.files.get(normalizePath(path))
    if (!f) throw new BinqError(`${path} is not a file`)
    return f.data
  }

  isDir(path: string) {
    const p = normalizePath(path) + '/'
    for (const k of this.files.keys()) if (k.startsWith(p)) return true
    return false
  }

  /** glob.glob(pattern): files and folders a pattern names, sorted; '*' does not cross '/'. */
  glob(pattern: string): string[] {
    const abs = normalizePath(pattern)
    const re = globRegex(abs)
    const depth = abs.split('/').length
    const out = new Set<string>()
    for (const k of this.files.keys()) {
      const parts = k.split('/')
      if (parts.length < depth) continue
      const cand = parts.slice(0, depth).join('/')
      if (re.test(cand)) out.add(cand)
    }
    return [...out].sort()
  }

  /** ninqlib/host.py: resolve + binqlib/epson.py: resolve. */
  resolve(path: string): string {
    if (path.startsWith('demo:')) {
      if (path in this.demos) return this.demos[path]
      const known = Object.keys(this.demos).sort()
      throw new BinqError(`No demo file is called '${path.slice(5)}'`, 'Demos: ' + (known.length ? known.map(k => k.slice(5)).join(', ') : '(none built: use --toy)'))
    }
    if (path.startsWith('epson:')) {
      const rest0 = path.slice(6)
      const slash = rest0.indexOf('/')
      const name = slash < 0 ? rest0 : rest0.slice(0, slash)
      const rest = slash < 0 ? '' : rest0.slice(slash + 1)
      if (name.includes('@')) {
        if (name in this.swaps) return rest ? this.swaps[name] + '/' + rest : this.swaps[name]
        throw new BinqError(`No file is given for '${name}'`, 'Use --swap NAME=PATH, or --toy for the toy driver')
      }
      if (!EPSON_FILES.includes(name)) throw new BinqError(`No Epson file is called '${name}'`, 'Known: ' + EPSON_FILES.join(', '))
      const base = this.swaps[name] ?? `/Library/Printers/EPSON/${name}`
      return rest ? base + '/' + rest : base
    }
    if (path.startsWith('~')) return '/home' + path.slice(1)
    // A relative path: the original resolved it against the server's folder; the browser has one folder of files,
    // the bundle, so it starts there ('ui/fixtures/…' names a fixture). REWB-002, judge fix 5.
    return path.startsWith('/') ? path : normalizePath(path, STATE)
  }

  canRead(path: string) {
    const real = normalizePath(path)
    return this.readRoots.some(r => real === r || real.startsWith(r.endsWith('/') ? r : r + '/'))
  }

  mayRead(path: string): string {
    const real = normalizePath(path)
    if (!this.canRead(real)) throw new BinqError(`Reading ${path} is not allowed.`, READABLE)
    return real
  }
}

/** demos.json as the recorder wrote it, with '<state>' for the state folder. */
export function loadNames(vfs: Vfs, names: { demos: Record<string, string>; swaps: Record<string, string> }) {
  const at = (p: string) => p.replace('<state>', STATE)
  vfs.demos = Object.fromEntries(Object.entries(names.demos).map(([k, v]) => [k, at(v)]))
  vfs.swaps = Object.fromEntries(Object.entries(names.swaps).map(([k, v]) => [k, at(v)]))
  for (const p of Object.values(vfs.swaps)) if (!vfs.readRoots.includes(p)) vfs.readRoots.push(p)
}
