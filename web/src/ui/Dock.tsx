// The dock: the layout (splits and tab groups) from state.layout, drawn with React. Ported from app.js node(),
// group(), drag(), zone(), resize(). Dragging a tab onto a group docks it left/right/top/bottom or into its tabs.
import { useRef } from 'react'
import { Store } from '../shared/ninq'
import { useAppDispatch, useAppSelector, selectBench, selectLocal, selectName } from '../app/store'
import { benchApi } from '../app/benchApi'
import { sendActions } from '../app/actions'
import { W, cursorOf, cursorSlot, kindOf, lookNow, paint8, syncAction, tileSlot } from '../legacy/bridge'
import { TileBody } from './TileBody'
import { Footer } from './Footer'
import { openSwatches } from './Swatches'

type Node = { tabs: string[]; active: string } | { split: 'row' | 'col'; sizes: number[]; children: Node[] }

export function Dock() {
  const local = useAppSelector(selectLocal)
  const bench = useAppSelector(selectBench)
  const name = useAppSelector(selectName)
  const d = useAppDispatch()
  const hover = useRef<{ t?: ReturnType<typeof setTimeout>; last: string }>({ last: '' })
  if (!bench) return null
  const lay = local.layout as Node | undefined

  // hovering a call or a node of a synced tile: warm what the tiles would need there
  const onPointerOver = (e: React.PointerEvent) => {
    const target = e.target as HTMLElement
    const el = target.closest<HTMLElement>('.tile'); if (!el || !name) return
    const t = bench.tiles[el.dataset.tile!]; if (!t || !t.opts?.sync || t.opts?.on) return
    const call = target.closest<HTMLElement>('.call'), nd = target.closest<HTMLElement>('.node')
    const a = call ? syncAction(t, 'call', { target: call.dataset.call }) : nd && t.kind === 'graph' ? syncAction(t, 'click', { id: nd.dataset.id }) : null
    clearTimeout(hover.current.t)
    if (a) hover.current.t = setTimeout(() => {
      const key = name + JSON.stringify([a])
      if (key === hover.current.last) return
      hover.current.last = key
      d(benchApi.endpoints.prefetch.initiate({ name, actions: [a] }))
    }, 250)
  }

  return (
    <section id="dock" className="dock" aria-label="Tiles" onPointerOver={onPointerOver}>
      {lay ? <LayoutNode n={lay} path={[]} /> : <div className="empty">This workspace has no tiles yet. Ask the agent to add some, or edit the script.</div>}
    </section>
  )
}

function LayoutNode({ n, path }: { n: Node; path: number[] }) {
  const cells = useRef<(HTMLDivElement | null)[]>([])
  const box = useRef<HTMLDivElement>(null)
  const d = useAppDispatch()
  const local = useAppSelector(selectLocal)
  if ('tabs' in n) return <Group n={n} />

  const resize = (e: React.PointerEvent, i: number) => {
    e.preventDefault()
    const g = e.currentTarget as HTMLElement
    g.classList.add('on')
    const row = n.split === 'row'
    const rect = box.current!.getBoundingClientRect()
    const total = row ? rect.width : rect.height
    const start = row ? e.clientX : e.clientY
    const sizes = [...n.sizes], a = sizes[i], b = sizes[i + 1]
    const move = (ev: PointerEvent) => {
      const dd = ((row ? ev.clientX : ev.clientY) - start) / total * 100
      const na = Math.max(6, Math.min(a + b - 6, a + dd))
      sizes[i] = Math.round(na * 100) / 100; sizes[i + 1] = Math.round((a + b - na) * 100) / 100
      cells.current[i]!.style.flex = `${sizes[i]} 1 0`; cells.current[i + 1]!.style.flex = `${sizes[i + 1]} 1 0`
    }
    const up = () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); g.classList.remove('on')
      const layout = JSON.parse(JSON.stringify(local.layout))
      let at = layout
      for (const k of path) at = at.children[k]
      at.sizes = sizes
      d(sendActions([{ type: 'layout/set', layout }]))
    }
    addEventListener('pointermove', move); addEventListener('pointerup', up)
  }

  return (
    <div className={`split ${n.split}`} ref={box}>
      {n.children.map((c, i) => [
        i > 0 && <div key={`g${i}`} className="gutter" onPointerDown={e => resize(e, i - 1)} />,
        <div key={`c${i}`} className="cell" style={{ flex: `${n.sizes[i]} 1 0` }} ref={el => { cells.current[i] = el }}>
          <LayoutNode n={c} path={[...path, i]} />
        </div>,
      ])}
    </div>
  )
}

function Group({ n }: { n: { tabs: string[]; active: string } }) {
  const bench = useAppSelector(selectBench)
  const local = useAppSelector(selectLocal)
  useAppSelector(s => s.page.drawRev)
  const d = useAppDispatch()
  const look = lookNow()
  const active = bench.tiles[n.active]
  const color = active && paint8(tileSlot(active, look), look)
  const style: Record<string, string> = {}
  if (color) style['--tile'] = color
  if (active && cursorOf(active)) style['--cur'] = paint8(cursorSlot(cursorOf(active)!), look)!

  const drag = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, .dot, .kind')) return
    const start = [e.clientX, e.clientY]
    let on = false, target: ReturnType<typeof zone> = null
    const ghost = document.getElementById('ghost')!, drop = document.getElementById('drop')!
    const move = (ev: PointerEvent) => {
      if (!on && Math.hypot(ev.clientX - start[0], ev.clientY - start[1]) < 6) return
      if (!on) { on = true; document.body.classList.add('dragging'); ghost.textContent = bench.tiles[id]?.title || id; ghost.hidden = false }
      ghost.style.left = ev.clientX + 12 + 'px'; ghost.style.top = ev.clientY + 10 + 'px'
      target = zone(ev.clientX, ev.clientY)
      if (!target) { drop.hidden = true; return }
      const r = target.rect, w = r.width, h = r.height
      const b = { left: [r.left, r.top, w / 2, h], right: [r.left + w / 2, r.top, w / 2, h], top: [r.left, r.top, w, h / 2], bottom: [r.left, r.top + h / 2, w, h / 2], tab: [r.left, r.top, w, h] }[target.where]!
      Object.assign(drop.style, { left: b[0] + 'px', top: b[1] + 'px', width: b[2] + 'px', height: b[3] + 'px' })
      drop.hidden = false
    }
    const up = () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up)
      document.body.classList.remove('dragging'); ghost.hidden = true; drop.hidden = true
      if (!on) { d(sendActions([{ type: 'layout/activate', id }])); return }
      if (!target || (target.tile === id && target.where === 'tab')) return
      if (Store.leaves(local.layout).length === 1) return
      d(sendActions([{ type: 'layout/dock', id, where: target.where, target: target.tile }]))
    }
    addEventListener('pointermove', move); addEventListener('pointerup', up)
  }

  return (
    <div className={'group' + (color ? ` tinted tint-${look.tint}` : '')} style={style as any} data-active={n.active}>
      <div className="tabs">
        {n.tabs.map(id => {
          const t = bench.tiles[id] || { id, title: id, kind: '?' }
          const cur = cursorOf(t)
          const tdoc = t.opts?.doc ? (typeof t.opts.doc === 'string' ? t.opts.doc : t.opts.doc.summary || '') : ''
          const c = paint8(tileSlot(t, look), look)
          const shownAs = kindOf(t)
          const busy = t.status === 'loading' || t.status === 'stale'
          const key = (f: () => void) => (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); f() } }
          const views = (el: HTMLElement) => W.viewsMenu(id, el)
          return (
            <div key={id} className={'tab' + (id === n.active ? ' active' : '') + (t.opts?.sync ? ' synced' : '') + (busy ? ' busy' : '')}
              data-tile={id} data-cursor={cur && cur !== 'nav' ? cur : undefined} style={c ? { ['--c' as any]: c } : undefined}
              title={`${tdoc ? tdoc + '\n' : ''}${id} · ui.${t.kind}${t.opts?.sync ? ` · follows the cursor ${cur}` : ''} · drag to dock it somewhere else`}
              onPointerDown={e => drag(e, id)}>
              <span className="dot" role="button" tabIndex={0} title="Color of this tile" aria-label={`Color of ${t.title}`}
                onClick={e => { e.stopPropagation(); openSwatches(id, e.currentTarget) }} onKeyDown={e => key(() => openSwatches(id, e.currentTarget as HTMLElement))(e)} />
              <span>{t.title}</span>
              <span className={'kind' + (shownAs !== t.kind ? ' other' : '')} role="button" tabIndex={0} title="Show it with another widget"
                aria-label={`${t.title} is shown as ${shownAs}; show it as…`}
                onClick={e => { e.stopPropagation(); views(e.currentTarget) }} onKeyDown={e => key(() => views(e.currentTarget as HTMLElement))(e)}>
                {shownAs + (cur && cur !== 'nav' ? ` · ${cur}` : '')}
              </span>
              <button type="button" aria-label={`Close ${t.title}`} onClick={e => { e.stopPropagation(); d(sendActions([{ type: 'layout/close', id }])) }}>×</button>
            </div>
          )
        })}
      </div>
      {active && <TileBody key={active.id} t={active} />}
      {active && <Footer t={active} />}
    </div>
  )
}

function zone(x: number, y: number): null | { tile: string; where: 'left' | 'right' | 'top' | 'bottom' | 'tab'; rect: DOMRect } {
  const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('.group')
  if (!el) return null
  const r = el.getBoundingClientRect()
  const fx = (x - r.left) / r.width, fy = (y - r.top) / r.height
  const onTabs = el.querySelector('.tabs')!.getBoundingClientRect().bottom > y
  let where: 'left' | 'right' | 'top' | 'bottom' | 'tab' = 'tab'
  if (!onTabs) {
    const dd = { left: fx, right: 1 - fx, top: fy, bottom: 1 - fy }
    const [k, v] = Object.entries(dd).sort((a, b) => a[1] - b[1])[0]
    if (v < 0.3) where = k as typeof where
  }
  return { tile: el.dataset.active!, where, rect: r }
}
