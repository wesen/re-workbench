// A tile's footer: how it was worked out (basis, assumptions, files), what it provides, how long it took (app.js footer()).
import { useAppDispatch, useAppSelector, selectName } from '../app/store'
import { benchApi } from '../app/benchApi'
import { page } from '../app/pageSlice'
import { toast } from '../app/actions'
import { cursorOf } from '../legacy/bridge'

export function Footer({ t }: { t: any }) {
  const d = useAppDispatch()
  const name = useAppSelector(selectName)
  const e = t.evidence
  const parts: React.ReactNode[] = []
  if (t.opts?.sync) parts.push(<span className="synced">follows {cursorOf(t) === 'nav' ? 'the cursor' : cursorOf(t)}</span>)
  if (e && e.basis === 'decoded') {
    parts.push(<span className={`basis ${e.issues ? 'unknown' : 'proven'}`}>{e.issues ? `${e.issues} issue${e.issues === 1 ? '' : 's'}` : 'decoded, no issues'}</span>)
    if (e.files?.length) parts.push('reads ' + e.files.join(', '))
  } else if (e) {
    parts.push(<span className={`basis ${e.basis}`}>{e.basis}</span>)
    const own = Object.keys(e.assumes || {}).filter(a => !/^A\d+$/.test(a))
    const lifting = Object.keys(e.assumes || {}).filter(a => /^A\d+$/.test(a))
    if (own.length || lifting.length) parts.push('assumes ' + [...own, ...(lifting.length ? [`A×${lifting.length}`] : [])].join(', '))
    if (e.files?.length) parts.push('reads ' + e.files.join(', '))
    if (e.volatile) parts.push('may differ next run')
  }
  if (t.page) parts.push(<span title="The worker sent part of this tile; the rest comes as you scroll, sort or group">{t.page.total.toLocaleString('en-US')} items, sent in pages</span>)
  if (t.builder) parts.push(<span title="A builder (s => tile): built again alone when what it read changes">built alone{t.reads?.length ? ' · reads ' + t.reads.slice(0, 4).join(', ') + (t.reads.length > 4 ? '…' : '') : ''}</span>)
  const provides = (t.tags || []).filter((x: string) => !x.startsWith('file:'))
  if (provides.length) parts.push('provides ' + provides.join(', '))
  parts.push(t.status === 'loading' ? 'working…' : t.status === 'stale' ? 'updating…' : `${t.ms ?? 0} ms`)

  const refresh = async () => {
    if (!name) return
    const res = await d(benchApi.endpoints.refresh.initiate({ name, ids: [t.id] }))
    if ('error' in res) d(toast((res.error as any).error))
    else d(page.actions.note(`working out ${res.data.refreshing.join(', ')} again`))
  }
  return (
    <div className="foot">
      <span className="ft">{parts.map((p, i) => <span key={i}>{i ? ' · ' : ''}{p}</span>)}</span>
      {t.bound === undefined && t.kind !== 'buttons' &&
        <button type="button" className="rf" title="Work this tile out again, from the files" aria-label={`Work ${t.title} out again`} onClick={refresh}>↻</button>}
    </div>
  )
}
