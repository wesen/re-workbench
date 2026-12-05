// QuickJS (WebAssembly) behind the small surface the Python original used from its `quickjs` binding:
// eval, a host callable, getting a global, calling a global function, running pending jobs.
// Values cross as JSON-able data (strings, numbers, booleans, null); everything else goes through JSON text.
import { newQuickJSWASMModuleFromVariant, type QuickJSContext, type QuickJSHandle, type QuickJSRuntime, type QuickJSWASMModule } from 'quickjs-emscripten-core'
import RELEASE_SYNC from '@jitl/quickjs-wasmfile-release-sync'          // the one variant used: no asyncify, no debug build

let MODULE: QuickJSWASMModule | null = null

/** Memory for one script's context, as binqlib/host.py: MEMORY. */
export const MEMORY = 256 * 1024 * 1024
/**
 * QuickJS's own stack limit. The Python host allowed 8 MiB, but here QuickJS's interpreter frames are WebAssembly
 * frames on V8's native stack (about 1 MB in a worker or in Node), which overflows at roughly 2,600 nested script
 * calls; past that V8 throws RangeError inside the WebAssembly module and the QuickJS runtime is left broken.
 * 256 KiB makes QuickJS refuse first, at about 1,250 nested calls (measured 2026-12-05, quickjs-emscripten 0.32).
 * A limit above the real stack is worse than none: 8 MiB makes every call fail at once.
 */
export const STACK = 256 * 1024

/** Load the WebAssembly module once (async); every Js after this is synchronous. */
export async function loadQuickJS(): Promise<QuickJSWASMModule> {
  return (MODULE ??= await newQuickJSWASMModuleFromVariant(RELEASE_SYNC))
}

function module(): QuickJSWASMModule {
  if (!MODULE) throw new Error('QuickJS is not loaded yet: await loadQuickJS() first')
  return MODULE
}

/** An exception thrown inside QuickJS. `text` is what the Python binding's JSException said: "Name: message\nstack". */
export class JSException extends Error {
  constructor(public text: string) { super(text.split('\n')[0]) }
}

type Plain = string | number | boolean | null | undefined

export class Js {
  runtime: QuickJSRuntime
  vm: QuickJSContext
  private fns = new Map<string, QuickJSHandle>()
  private disposed = false

  constructor(opts: { memory?: number; stack?: number } = {}) {
    this.runtime = module().newRuntime()
    if (opts.memory) this.runtime.setMemoryLimit(opts.memory)
    if (opts.stack) this.runtime.setMaxStackSize(opts.stack)
    this.vm = this.runtime.newContext()
  }

  /** globalThis[name] = a function that calls fn with plain arguments and returns its plain result. */
  addCallable(name: string, fn: (...args: any[]) => Plain) {
    const vm = this.vm
    const h = vm.newFunction(name, (...args) => this.handle(fn(...args.map(a => vm.dump(a)))))
    vm.setProp(vm.global, name, h)
    h.dispose()
  }

  /** Evaluate code for its effect (libraries, the wrapped script). Throws JSException. */
  exec(code: string, filename = '<input>') {
    const r = this.vm.evalCode(code, filename)
    if (r.error) throw this.exception(r.error)
    r.value.dispose()
  }

  /** Evaluate an expression and return its value as plain data. */
  eval(code: string, filename = '<input>'): any {
    const r = this.vm.evalCode(code, filename)
    if (r.error) throw this.exception(r.error)
    const v = this.vm.dump(r.value)
    r.value.dispose()
    return v
  }

  /** globalThis[name], as plain data. */
  get(name: string): any {
    const h = this.vm.getProp(this.vm.global, name)
    const v = this.vm.dump(h)
    h.dispose()
    return v
  }

  /** Keep a handle on the function an expression names (before the script can delete or replace it). */
  pin(expr: string) {
    if (this.fns.has(expr)) return
    const r = this.vm.evalCode(expr, '<input>')
    if (r.error) throw this.exception(r.error)
    this.fns.set(expr, r.value)
  }

  /** Call the function an expression names ('__ninq_store.call') with plain arguments. */
  call(expr: string, ...args: Plain[]): any {
    this.pin(expr)
    const vm = this.vm
    const fn = this.fns.get(expr)!
    const hs = args.map(a => this.handle(a))
    try {
      const r = vm.callFunction(fn, vm.undefined, ...hs)
      if (r.error) throw this.exception(r.error)
      const v = vm.dump(r.value)
      r.value.dispose()
      return v
    } finally {
      for (const h of hs) h.dispose()
    }
  }

  /** Run promise jobs until none are left (the Python loop `while js.execute_pending_job(): pass`). */
  runJobs() {
    for (;;) {
      const r = this.runtime.executePendingJobs(-1)
      if (r.error) {
        const e = this.exception(r.error)
        throw e
      }
      if (r.value === 0) return
    }
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    for (const h of this.fns.values()) h.dispose()
    this.fns.clear()
    try {
      this.vm.dispose()
      this.runtime.dispose()
    } catch (e) {
      // a leaked handle makes QuickJS assert when the runtime goes away; the memory is lost, the worker goes on
      console.warn('QuickJS context was not disposed cleanly:', e)
    }
  }

  private handle(v: Plain): QuickJSHandle {
    const vm = this.vm
    if (v === undefined) return vm.undefined
    if (v === null) return vm.null
    if (typeof v === 'string') return vm.newString(v)
    if (typeof v === 'number') return vm.newNumber(v)
    if (typeof v === 'boolean') return v ? vm.true : vm.false
    return vm.newString(JSON.stringify(v))
  }

  private exception(h: QuickJSHandle): JSException {
    const e = this.vm.dump(h)
    h.dispose()
    if (e && typeof e === 'object') {
      const head = e.name ? `${e.name}: ${e.message ?? ''}` : String(e.message ?? JSON.stringify(e))
      return new JSException(head + (e.stack ? '\n' + String(e.stack).replace(/\n$/, '') : ''))
    }
    return new JSException(String(e))
  }
}
