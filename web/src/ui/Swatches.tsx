// One tile's color (app.js swatches()): the eight slots of the palette, auto, or none.
import { useEffect, useState } from 'react'
import { useAppDispatch, useAppSelector, selectBench } from '../app/store'
import { sendActions } from '../app/actions'
import { SLOTS, lookNow, paint8 } from '../legacy/bridge'

let openFn: (id: string, anchor: HTMLElement) => void = () => {}
export const openSwatches = (id: string, anchor: HTMLElement) => openFn(id, anchor)

export function Swatches() {
  const [at, setAt] = useState<null | { id: string; left: number; top: number }>(null)
  const bench = useAppSelector(selectBench)
  const d = useAppDispatch()
  openFn = (id, anchor) => {
    const r = anchor.getBoundingClientRect()
    setAt({ id, left: Math.min(r.left, innerWidth - 230), top: r.bottom + 6 })
  }
  useEffect(() => {
    const down = (e: PointerEvent) => { const t = e.target as HTMLElement; if (!t.closest('#swatches') && !t.closest('.tab .dot')) setAt(null) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setAt(null) }
    document.addEventListener('pointerdown', down); addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', down); removeEventListener('keydown', key) }
  }, [])
  if (!at || !bench?.tiles[at.id]) return <div id="swatches" className="swatches" hidden />
  const t = bench.tiles[at.id], look = lookNow()
  const now = look.colors[at.id] ?? t.opts?.color ?? null
  const pick = (c: string) => { d(sendActions([{ type: 'look/color', id: at.id, color: c === 'auto' ? null : c }])); setAt(null) }
  return (
    <div id="swatches" className="swatches" role="dialog" aria-label="Tile color" style={{ left: at.left, top: at.top }}>
      <div className="lab">{t.title}</div>
      <div className="sw">{SLOTS.map(sl => <button key={sl} type="button" className={now === sl ? 'on' : ''} title={sl} aria-label={sl} style={{ background: paint8(sl, look)! }} onClick={() => pick(sl)} />)}</div>
      <div className="sw2"><button type="button" onClick={() => pick('auto')}>auto</button><button type="button" onClick={() => pick('none')}>no color</button></div>
    </div>
  )
}
