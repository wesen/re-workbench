// What app.js did with a bench when the server answered (show, accept, merge), as functions over the RTK Query
// cache entry. The entry is the bench the worker sent, plus __late: tiles that arrived after a run started, kept
// over an older run's (newer generations win).

export type LateTiles = Record<string, { gen: number; tile: any }>

/** A tile the worker finished later (a job, a refresh, a file that changed). Returns how many were taken. */
export function mergeTiles(d: any, tiles: Record<string, any> | undefined, gen = 0) {
  if (!d || !tiles) return 0
  const late: LateTiles = (d.__late ||= {})
  let n = 0
  for (const [id, t] of Object.entries(tiles)) {
    if (!d.tiles?.[id] || (late[id] && late[id].gen > gen)) continue
    d.tiles[id] = t
    late[id] = { gen, tile: t }
    n++
  }
  return n
}

/** A whole new bench (a run): keep late tiles that are newer than the run, and the newer state of the two. */
export function showInto(d: any, bench: any) {
  const late: LateTiles = { ...(d?.__late || {}) }
  const out = { ...bench, tiles: { ...bench.tiles } }
  for (const [id, l] of Object.entries(late)) {
    if (out.tiles[id] && l.gen >= (bench.gen ?? 0)) out.tiles[id] = l.tile
    else delete late[id]
  }
  out.__late = late
  if (d && bench.rev !== undefined && bench.rev < (d.rev ?? 0)) { out.state = d.state; out.rev = d.rev }
  return out
}

/** The answer to dispatch/undo/restore. */
export function acceptInto(d: any, out: any) {
  if (!d) return
  // a new run replaces the entry (an Immer recipe may return a new value only if it did not change the draft)
  if (out.bench) return showInto(d, out.history ? { ...out.bench, history: out.history } : out.bench)
  if (out.history) d.history = out.history
  if (out.rev === undefined || out.rev >= (d.rev ?? 0)) {
    d.state = out.state
    if (out.rev !== undefined) d.rev = out.rev
  }
  if (out.tiles) mergeTiles(d, out.tiles, out.gen)
}

/** The status line's note for an answer (as app.js accept()). */
export function noteOf(out: any) {
  const short = (paths: string[]) => [...new Set(paths.map(x => x.split('.').slice(0, 2).join('.')))].slice(0, 3).join(', ')
  const base = out.rerun === 'tiles' ? `built again: ${(out.rebuilt || []).join(', ')} (read ${short(out.reason || [])})`
    : out.rerun ? `re-ran: ${short(out.reason || [])} changed` : out.changed?.length ? `drawn here: ${short(out.changed)}` : ''
  return out.replay ? `${base} · replay: not recomputed` : base
}
