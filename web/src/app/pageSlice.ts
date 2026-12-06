// What only this page knows: which workspace is open, the actions sent but not answered yet (applied on top of the
// worker's state, as app.js rebase()), the cursor last used, the status note, toasts, which drawers are open.
import { createSlice, type PayloadAction } from '@reduxjs/toolkit'
import type { Action } from '../shared/ninq'

export type Toast = { id: number; text: string; info?: boolean }

/** The agent drawer starts open unless this browser closed it last time, as the original's (app.js:1366). (Until
 *  REWB-006 it started closed, while the agent was not in the browser yet.) */
const agentOn = () => { try { return localStorage.getItem('ninq.agent') !== 'off' } catch { return true } }

export type PageState = {
  name: string | null
  inflight: Action[][]
  focus: string
  note: string
  busy: number
  toasts: Toast[]
  script: boolean
  agent: boolean
  modal: null | 'presets'
  /** bumped when the legacy widgets change page-only drawing state (a table's sort) */
  drawRev: number
}

const initial: PageState = { name: null, inflight: [], focus: 'nav', note: '', busy: 0, toasts: [], script: false, agent: agentOn(), modal: null, drawRev: 0 }
let toastId = 0

export const page = createSlice({
  name: 'page',
  initialState: initial,
  reducers: {
    open(s, a: PayloadAction<string>) {
      if (a.payload !== s.name) { s.inflight = []; s.focus = 'nav'; s.note = '' }
      s.name = a.payload
    },
    send(s, a: PayloadAction<Action[]>) { s.inflight.push(a.payload) },
    answered(s) { s.inflight.shift() },
    focus(s, a: PayloadAction<string>) { s.focus = a.payload },
    note(s, a: PayloadAction<string>) { s.note = a.payload },
    busy(s, a: PayloadAction<1 | -1>) { s.busy += a.payload },
    toast: {
      reducer(s, a: PayloadAction<Toast>) { s.toasts = [...s.toasts.slice(-3), a.payload] },
      prepare(text: string, info?: boolean) { return { payload: { id: ++toastId, text, info } } },
    },
    dismiss(s, a: PayloadAction<number>) { s.toasts = s.toasts.filter(t => t.id !== a.payload) },
    toggle(s, a: PayloadAction<'script' | 'agent'>) {
      s[a.payload] = !s[a.payload]
      if (a.payload === 'agent') try { localStorage.setItem('ninq.agent', s.agent ? 'on' : 'off') } catch { /* private mode */ }
    },
    modal(s, a: PayloadAction<PageState['modal']>) { s.modal = a.payload },
    redraw(s) { s.drawRev++ },
  },
})
