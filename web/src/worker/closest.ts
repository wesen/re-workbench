// binqlib/errors.py: closest — difflib.get_close_matches(word, options, n=3, cutoff=0.5), which writes the hint of
// a `value.prop` error ("Did you mean entropy?"). A port, because the hint is part of what the original says: the
// ratio is difflib's SequenceMatcher ratio (2·matches / (len(a)+len(b))), the blocks come from its queue of
// find_longest_match calls, and autojunk (its "popular element" filter, for sequences of 200 or more) is kept.
// What is not kept: JavaScript iterates UTF-16 units where Python iterates code points, so two strings that differ
// only in characters outside the basic plane could score differently; column names are ASCII.

/** difflib.get_close_matches: the best `count` of `options`, best first, at least `cutoff` like `word`. */
export function closest(word: string, options: readonly string[], count = 3, cutoff = 0.5): string[] {
  if (!(count > 0)) throw new Error('n must be > 0')
  const scored: Entry[] = []
  for (const text of options) {
    const ratio = sequenceRatio(text, word)
    if (ratio >= cutoff) scored.push({ ratio, text, order: -scored.length })
  }
  return nlargest(count, scored).map(e => e.text)
}

/** SequenceMatcher(a, b).ratio() */
export function sequenceRatio(a: string, b: string): number {
  const total = a.length + b.length
  if (total === 0) return 1
  let matches = 0
  for (const [, , size] of matchingBlocks(a, b)) matches += size
  return (2 * matches) / total
}

type Entry = { ratio: number; text: string; order: number }

/** heapq.nlargest(n, entries): sorted(entries, reverse=True)[:n], or a heap of the best n — and *which* of several
 *  equal entries falls out depends on the heap, so this is the heap. An entry compares as (ratio, text) with the
 *  order it came in, as Python's `(elem, order)` tuples do; the entry the heap drops is its smallest. */
function nlargest(n: number, entries: Entry[]): Entry[] {
  const cmp = (a: Entry, b: Entry) => a.ratio - b.ratio || (a.text < b.text ? -1 : a.text > b.text ? 1 : 0) || a.order - b.order
  if (n >= entries.length) return [...entries].sort((a, b) => cmp(b, a))
  const heap = entries.slice(0, n)
  const down = (at: number) => {
    for (;;) {
      const left = 2 * at + 1, right = left + 1
      let small = at
      if (left < heap.length && cmp(heap[left], heap[small]) < 0) small = left
      if (right < heap.length && cmp(heap[right], heap[small]) < 0) small = right
      if (small === at) return
      ;[heap[at], heap[small]] = [heap[small], heap[at]]
      at = small
    }
  }
  for (let i = (heap.length >> 1) - 1; i >= 0; i--) down(i)
  let top = heap[0]
  let order = -n
  for (const entry of entries.slice(n)) {
    // Python compares the elements, not the entries: `if top < elem`
    if (top.ratio < entry.ratio || (top.ratio === entry.ratio && top.text < entry.text)) {
      heap[0] = { ...entry, order }
      down(0)
      top = heap[0]
      order -= 1
    }
  }
  return heap.sort((a, b) => cmp(b, a))
}

type Block = [number, number, number]

/** SequenceMatcher.get_matching_blocks() */
function matchingBlocks(a: string, b: string): Block[] {
  const b2j = indexes(b)
  const queue: [number, number, number, number][] = [[0, a.length, 0, b.length]]
  const blocks: Block[] = []
  while (queue.length) {
    const [alo, ahi, blo, bhi] = queue.pop()!
    const found = longestMatch(a, b, b2j, alo, ahi, blo, bhi)
    if (found[2]) {
      blocks.push(found)
      if (alo < found[0] && blo < found[1]) queue.push([alo, found[0], blo, found[1]])
      if (found[0] + found[2] < ahi && found[1] + found[2] < bhi) queue.push([found[0] + found[2], ahi, found[1] + found[2], bhi])
    }
  }
  blocks.sort((x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2])
  const out: Block[] = []
  let [i1, j1, k1] = [0, 0, 0]
  for (const [i2, j2, k2] of blocks) {
    if (i1 + k1 === i2 && j1 + k1 === j2) k1 += k2
    else {
      if (k1) out.push([i1, j1, k1])
      i1 = i2; j1 = j2; k1 = k2
    }
  }
  if (k1) out.push([i1, j1, k1])
  return out
}

/** SequenceMatcher.find_longest_match(), without junk: the earliest longest block, then extended either side. */
function longestMatch(a: string, b: string, b2j: Map<string, number[]>, alo: number, ahi: number, blo: number, bhi: number): Block {
  let [besti, bestj, bestsize] = [alo, blo, 0]
  let j2len = new Map<number, number>()
  for (let i = alo; i < ahi; i++) {
    const next = new Map<number, number>()
    for (const j of b2j.get(a[i]) ?? []) {
      if (j < blo) continue
      if (j >= bhi) break
      const k = (j2len.get(j - 1) ?? 0) + 1
      next.set(j, k)
      if (k > bestsize) { besti = i - k + 1; bestj = j - k + 1; bestsize = k }
    }
    j2len = next
  }
  while (besti > alo && bestj > blo && a[besti - 1] === b[bestj - 1]) { besti--; bestj--; bestsize++ }
  while (besti + bestsize < ahi && bestj + bestsize < bhi && a[besti + bestsize] === b[bestj + bestsize]) bestsize++
  return [besti, bestj, bestsize]
}

/** SequenceMatcher's b2j: element → where it is, leaving out the "popular" ones (autojunk) of a long sequence. */
function indexes(b: string): Map<string, number[]> {
  const all = new Map<string, number[]>()
  for (let i = 0; i < b.length; i++) {
    const list = all.get(b[i])
    if (list) list.push(i)
    else all.set(b[i], [i])
  }
  if (b.length >= 200) {
    const popular = new Set<string>()
    for (const [el, at] of all) if (at.length > b.length / 100 + 1) popular.add(el)
    for (const el of popular) all.delete(el)
  }
  return all
}
