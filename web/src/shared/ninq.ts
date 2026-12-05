// The original store.js and shapes.js, unchanged: each assigns itself to globalThis (NinqStore, NinqShapes).
// The same import works in the page and in the worker.
import '@ninq/js/store.js'
import '@ninq/js/shapes.js'

export type State = Record<string, any>
export type Action = { type: string; [k: string]: unknown }
export type Slices = Record<string, any>

export interface NinqStoreApi {
  get(obj: unknown, path: string): any
  leaves(layout: unknown): string[]
  defaultLayout(ids: string[]): unknown
  normalize(layout: unknown, ids: string[], closed: string[]): unknown
  reduce(state: State, action: Action, slices: Slices, ctx: { ids: string[] }): State
  diff(a: State, b: State): string[]
  touches(changed: string[], reads: string[]): string[]
  resolve(opts: unknown, view: unknown): any
  fill(template: unknown, payload: unknown, view: unknown): Action
  withInitial(state: State, slices: Slices): State
  persistable(state: State, slices: Slices): { kept: State; memory: State }
  derive(state: State, selectors: unknown[], values: Record<string, unknown>): any
  [k: string]: any
}
export interface NinqShapesApi {
  serve(value: unknown, q: unknown): any
  at(value: unknown, path: string): any
  [k: string]: any
}

export const Store = (globalThis as any).NinqStore as NinqStoreApi
export const Shapes = (globalThis as any).NinqShapes as NinqShapesApi
