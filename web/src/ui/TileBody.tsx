// A tile's body, drawn by the original widget renderer (legacy/bridge). React owns the element and decides when to
// call the renderer: whenever what the drawing depends on (drawKey, as app.js refresh()) changed.
import { useLayoutEffect, useRef } from 'react'
import { useAppSelector, selectLocal, selectView } from '../app/store'
import { S, draw, drawKey } from '../legacy/bridge'

export function TileBody({ t }: { t: any }) {
  const ref = useRef<HTMLDivElement>(null)
  // subscribe to what drawKey reads, so this component renders when it may have changed
  useAppSelector(selectLocal)
  useAppSelector(selectView)
  useAppSelector(s => s.page.drawRev)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    let rec = S.bodies.get(t.id)
    if (!rec || rec.el !== el) { rec = { key: null, el }; S.bodies.set(t.id, rec) }
    const key = drawKey(t)
    if (key === rec.key) return
    const first = rec.key === null
    rec.key = key
    const scrolled = draw(t, el)
    const kept = S.scroll[t.id]
    if (first && kept && !scrolled) { el.scrollTop = kept[0]; el.scrollLeft = kept[1] }
  })

  useLayoutEffect(() => {
    const el = ref.current
    return () => {
      if (el) S.scroll[t.id] = [el.scrollTop, el.scrollLeft]
      if (S.bodies.get(t.id)?.el === el) S.bodies.delete(t.id)
    }
  }, [t.id])

  return <div className="tile" data-tile={t.id} ref={ref} />
}
