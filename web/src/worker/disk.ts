// Where the bench keeps what outlives a reload (REWB-003): the original's state folder (workspaces/<name>.js,
// workspaces/.history/<name>.jsonl, workspaces/.project.json), in the browser's origin-private file system (OPFS).
// The App calls write/append synchronously, as its code that changes a workspace is synchronous; the OPFS disk
// queues them and performs them in order. MemoryDisk stands in for it in tests (and in a tab that keeps nothing).
import { BinqError } from './protocol'

export type Stored = Map<string, { text: string; mtime: number }>

export interface Disk {
  /** 'opfs': kept in this browser; 'memory': lost on reload (`why` says why) */
  readonly kind: 'opfs' | 'memory'
  readonly why?: string
  /** every file, by its path relative to the folder ('workspaces/x.js') */
  load(): Promise<Stored>
  /** replace a file */
  write(path: string, text: string): void
  /** add to the end of a file */
  append(path: string, text: string): void
  /** remove every file */
  clear(): Promise<void>
  /** resolves when every write and append so far is done */
  settled(): Promise<void>
}

/** Files in memory. Two Apps given the same MemoryDisk see each other's writes, as two starts of the worker would. */
export class MemoryDisk implements Disk {
  readonly kind = 'memory' as const
  files: Stored = new Map()
  constructor(public readonly why?: string, files?: Stored) { if (files) this.files = files }
  async load() { return new Map([...this.files].map(([k, v]) => [k, { ...v }])) }
  write(path: string, text: string) { this.files.set(path, { text, mtime: Date.now() / 1000 }) }
  append(path: string, text: string) {
    const was = this.files.get(path)
    this.files.set(path, { text: (was?.text ?? '') + text, mtime: Date.now() / 1000 })
  }
  async clear() { this.files.clear() }
  async settled() { /* nothing waits */ }
}

/** A disk that keeps what it loaded but writes nothing: a second tab starts where the first left off. */
export class ReadOnlyDisk implements Disk {
  readonly kind = 'memory' as const
  constructor(private from: Disk, public readonly why: string) {}
  load() { return this.from.load() }
  write() { /* not kept */ }
  append() { /* not kept */ }
  async clear(): Promise<void> { throw new BinqError('This tab does not keep the workspaces, so it cannot start them over.', this.why) }
  async settled() { /* nothing written */ }
}

// --- OPFS -------------------------------------------------------------------------------------------------------------

type Op = { kind: 'write' | 'append'; text: string }

/** OPFS under one folder, written through sync access handles (dedicated workers only). Operations on one file are
 *  merged while they wait: a write replaces whatever waited before it, appends join. Files are written one at a time,
 *  in the order they were first touched. */
export class OpfsDisk implements Disk {
  readonly kind = 'opfs' as const
  readonly why = undefined
  private waiting = new Map<string, Op[]>()
  private chain: Promise<void> = Promise.resolve()
  /** the last error a write met, for the info (a full disk, a handle another tab holds) */
  failure: string | null = null

  private constructor(private root: FileSystemDirectoryHandle) {}

  /** The folder `name` at the OPFS root; null when this browser has no OPFS (or refuses it, as some private modes do). */
  static async open(name = 'rewb'): Promise<OpfsDisk | null> {
    try {
      const top = await navigator.storage.getDirectory()
      return new OpfsDisk(await top.getDirectoryHandle(name, { create: true }))
    } catch { return null }
  }

  async load(): Promise<Stored> {
    const out: Stored = new Map()
    const walk = async (dir: FileSystemDirectoryHandle, prefix: string) => {
      for await (const [name, h] of (dir as any).entries() as AsyncIterable<[string, FileSystemHandle]>) {
        if (h.kind === 'directory') await walk(h as FileSystemDirectoryHandle, prefix + name + '/')
        else {
          const f = await (h as FileSystemFileHandle).getFile()
          out.set(prefix + name, { text: await f.text(), mtime: f.lastModified / 1000 })
        }
      }
    }
    await walk(this.root, '')
    return out
  }

  write(path: string, text: string) { this.queue(path, { kind: 'write', text }) }
  append(path: string, text: string) { this.queue(path, { kind: 'append', text }) }
  private closed = false

  private queue(path: string, op: Op) {
    if (this.closed) return
    const ops = this.waiting.get(path)
    if (ops) {                                             // still waiting: merge
      if (op.kind === 'write') ops.splice(0, ops.length, op)
      else if (ops[ops.length - 1].kind === 'append') ops[ops.length - 1] = { kind: 'append', text: ops[ops.length - 1].text + op.text }
      else ops.push(op)
      return
    }
    this.waiting.set(path, [op])
    this.chain = this.chain.then(async () => {
      const todo = this.waiting.get(path)!
      this.waiting.delete(path)
      try { await this.perform(path, todo) } catch (e) { this.failure = `${path}: ${(e as Error)?.message ?? e}` }
    })
  }

  private async perform(path: string, ops: Op[]) {
    const parts = path.split('/')
    let dir = this.root
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true })
    const fh = await dir.getFileHandle(parts[parts.length - 1], { create: true })
    const h = await (fh as any).createSyncAccessHandle() as { getSize(): number; truncate(n: number): void; write(b: Uint8Array, o: { at: number }): number; flush(): void; close(): void }
    try {
      const enc = new TextEncoder()
      for (const op of ops) {
        const bytes = enc.encode(op.text)
        if (op.kind === 'write') { h.truncate(0); h.write(bytes, { at: 0 }) }
        else h.write(bytes, { at: h.getSize() })
      }
      h.flush()
    } finally { h.close() }
  }

  async clear() {
    await this.settled()
    this.closed = true                                     // the page reloads; nothing this worker does now is kept
    for await (const [name] of (this.root as any).entries() as AsyncIterable<[string, FileSystemHandle]>)
      await this.root.removeEntry(name, { recursive: true })
  }

  async settled() {
    let seen: Promise<void> | null = null
    while (seen !== this.chain) { seen = this.chain; await seen }     // writes queued while waiting are waited for too
  }
}
