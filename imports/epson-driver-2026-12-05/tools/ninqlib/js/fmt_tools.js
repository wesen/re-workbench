'use strict'
/* ninq/fmt tools: explore bytes nobody has described, scan for what's embedded, cut streams into frames, describe a
 * format step by step (a session: every step an action, so the person and the agent share it and can undo it), and
 * export grammars to Kaitai Struct and C.
 */
;(function (global) {
  const F = global.__fmt
  const { FMT, fail, hex, toHex, asBytes, text, Source, Stream, Cursor, Scope, Ctx, Short, read, decode, didYouMean, isPlainObject, query, ALGOS, FORMATS, jsonify, innerOf, fixedOf, docOf, trace, toSource, pos } = F
  const { src, struct, array, bytes, str, rest, magic, u8, u16, u32 } = FMT
  const sourceOf = toSource
  // a list of samples: a query, an array of byte-likes, or one byte-like
  const samplesOf = x => {
    if (x && x.__fmt_query) x = x.run()
    if (Array.isArray(x) && x.length && x.every(n => typeof n === 'number')) return [toSource(x).data()]
    return (Array.isArray(x) ? x : [x]).map(y => toSource(y).data())
  }

  // --- explore: what bytes look like ---------------------------------------------------------------------------------
  function explore(x) {
    const source = sourceOf(x)
    const data = () => source.data()
    return F.strictly(`explore(${source.desc})`, {
      entropy(o = {}) {
        const w = o.window || 256, per = o.perRow || 16
        return query(() => {
          const d = data(), rows = []
          for (let at = 0; at < d.length; at += w * per) {
            const row = { at }
            for (let k = 0; k < per && at + k * w < d.length; k++) {
              const counts = new Uint32Array(256), from = at + k * w, to = Math.min(d.length, from + w)
              for (let i = from; i < to; i++) counts[d[i]]++
              let e = 0
              for (const c of counts) if (c) { const p = c / (to - from); e -= p * Math.log2(p) }
              row[`+${(k * w).toString(16)}`] = Math.round(e / 8 * 100) / 100
            }
            rows.push(row)
          }
          return rows
        })
      },
      strings(o = {}) {
        const min = o.min || 4
        return query(() => {
          const d = data(), out = []
          let start = -1
          for (let i = 0; i <= d.length; i++) {
            const ok = i < d.length && d[i] >= 0x20 && d[i] < 0x7f
            if (ok && start < 0) start = i
            if (!ok && start >= 0) { if (i - start >= min) out.push({ at: start, size: i - start, text: text(d.subarray(start, Math.min(i, start + 200)), 'latin1') }); start = -1 }
            if (out.length >= (o.limit || 2000)) break
          }
          return out
        })
      },
      // records of a fixed size show up as bytes that repeat at that distance
      strides(o = {}) {
        return query(() => {
          const d = data(), from = o.from || 0, to = Math.min(d.length, o.to || d.length, from + 65536)
          const counts = new Uint32Array(256)
          for (let i = from; i < to; i++) counts[d[i]]++
          let base = 0
          for (const c of counts) base += (c / (to - from)) ** 2
          const scores = []
          for (let s = 2; s <= Math.min(o.max || 512, (to - from) >> 2); s++) {
            let same = 0, n = 0
            for (let i = from; i + s < to; i++) { n++; if (d[i] === d[i + s]) same++ }
            scores.push({ stride: s, score: n ? ((same / n) - base) / (1 - base || 1) : 0 })
          }
          const best = scores.filter((x, i) => x.score > 0.15 && (!scores[i - 1] || scores[i - 1].score <= x.score) && (!scores[i + 1] || scores[i + 1].score <= x.score))
          // a stride whose multiples also score is the record size; keep the smallest of a family
          const out = best.filter(b => !best.some(o2 => o2.stride < b.stride && b.stride % o2.stride === 0 && o2.score >= b.score * 0.8))
          return out.sort((a, b) => b.score - a.score).slice(0, 5).map(b => ({ stride: b.stride, score: Math.round(b.score * 100) / 100, from, count: Math.floor((to - from) / b.stride) }))
        })
      },
      // numbers near the start that could be counts or sizes: of the file, of what follows, of records
      counts(o = {}) {
        return query(() => {
          const d = data(), out = [], dv = new DataView(d.buffer, d.byteOffset, d.length)
          const strides = o.strides || explore(source).strides().run().map(s => s.stride)
          for (let at = 0; at + 2 <= Math.min(d.length, o.within || o.header || 128); at += 2) {
            const views = [['u16.le', dv.getUint16(at, true)], ['u16.be', dv.getUint16(at, false)]]
            if (at + 4 <= d.length) views.push(['u32.le', dv.getUint32(at, true)], ['u32.be', dv.getUint32(at, false)])
            for (const [as, v] of views) {
              if (v < 2) continue
              const means = []
              if (v === d.length) means.push('the file size')
              if (v === d.length - at) means.push('the size from here to the end')
              for (const s of strides) for (let head = 0; head <= 0x100; head += 4) if (v * s + head === d.length) means.push(`the number of ${s}-byte records after ${hex(head)}`)
              if (o.header && v < d.length - o.header && d[o.header + v - 1] === 0 && d[o.header + v - 2] !== 0) means.push(`the size of the NUL-terminated block right after the ${o.header}-byte header`)
              if (means.length) out.push({ at, as, value: v, means: [...new Set(means)].slice(0, 3).join('; ') })
            }
          }
          return out
        })
      },
      draft(o = {}) { return draft(source, o) },
    })
  }
  explore.diff = (a, b) => query(() => {
    const x = sourceOf(a).data(), y = sourceOf(b).data(), out = []
    const n = Math.max(x.length, y.length)
    for (let i = 0; i < n;) {
      if (x[i] === y[i]) { i++; continue }
      let j = i
      while (j < n && x[j] !== y[j]) j++
      out.push({ at: i, size: j - i, a: toHex(x.subarray(i, j), ' '), b: toHex(y.subarray(i, j), ' ') })
      i = j
    }
    return out
  })
  // which checksum, over which range, gives the value stored at `at` (in every sample given). A negative `at` counts from
  // the end and names the checksum's last byte: { at: -1, size: 2 } is a 16-bit checksum in the last two bytes, while
  // { at: -2, size: 2 } ends one byte before the end. Samples of different sizes then go together, and a range ends where
  // the checksum starts. When no combination holds in every sample (three or more), the answer is the near misses: those
  // that hold in all but a few (one in twenty, at least one), each with `samples` (how many hold), `of` (how many were
  // given) and `misses` (the indices of the samples where it does not hold, the first 8), fewest misses first; one
  // damaged or different sample then shows up by its index instead of emptying the answer. `near: false` leaves them out.
  explore.checksum = (samples, o = {}) => query(() => {
    const list = samplesOf(samples)
    if (o.at === undefined) fail('explore.checksum(samples, { at, size }): where the checksum is (-1 for the last byte).')
    const at0 = pos(o.at, 'at'), size = o.size || 2
    const where = d => at0 < 0 ? d.length + at0 - (size - 1) : at0
    const slack = o.near === false || list.length < 3 ? 0 : Math.max(1, Math.floor(list.length / 20))
    const out = [], near = []
    for (const algo of ALGOS()) {
      if (algo.width > size * 8) continue
      for (const endian of size === 1 ? ['le'] : ['le', 'be']) {
        const ranges = []
        for (let from = 0; from <= (o.maxStart ?? 16); from++) ranges.push([from, null])
        if (o.after !== false && at0 >= 0) ranges.push([at0 + size, 'end'])
        for (const [from, to] of ranges) {
          const holds = d => {
            const at = where(d), end = to === 'end' ? d.length : at
            if (at < 0 || at + size > d.length || end <= from) return false
            const dv = new DataView(d.buffer, d.byteOffset, d.length)
            const stored = size === 1 ? d[at] : size === 2 ? dv.getUint16(at, endian === 'le') : dv.getUint32(at, endian === 'le')
            return algo.compute(d.subarray(from, end)) === stored
          }
          const misses = []
          for (let i = 0; i < list.length && misses.length <= slack; i++) if (!holds(list[i])) misses.push(i)
          const found = { algo: algo.name, from, to: to === 'end' ? 'the end' : at0 < 0 ? 'the checksum' : at0, at: at0, size, endian: size === 1 ? null : endian }
          if (!misses.length) out.push({ ...found, samples: list.length })
          else if (misses.length <= slack) near.push({ ...found, samples: list.length - misses.length, of: list.length, misses: misses.slice(0, 8) })
        }
      }
    }
    return out.length ? out : near.sort((a, b) => a.misses.length - b.misses.length)
  })

  // samples of one kind of message, side by side: what each offset holds across them. Each offset gets a guess (constant,
  // a few values, a count up, a length of what follows, text, a checksum) with the values that made it, and suggest()
  // turns the guesses into session steps (s.at(n).define(as, name, { why })).
  explore.align = (samples, o = {}) => {
    const list = samplesOf(samples)
    if (list.length < 2) fail('explore.align(samples): give two or more samples of the same kind of message.')
    const rows = () => {
      const min = Math.min(...list.map(d => d.length)), max = Math.max(...list.map(d => d.length))
      const out = []
      const printable = b => b >= 0x20 && b < 0x7f
      let i = 0
      // a checksum in the last byte, over everything before it
      const sums = explore.checksum(list, { at: -1, size: 1, maxStart: 0, near: false }).run()
      while (i < min) {
        const col = list.map(d => d[i])
        const distinct = [...new Set(col)]
        // text: printable in every sample, at least 3 bytes on, and not all the same
        let n = 0
        while (i + n < min && list.every(d => printable(d[i + n]))) n++
        if (n >= 3 || (n >= 1 && list.every(d => i + n === d.length - (sums.length ? 1 : 0)))) {
          const texts = list.map(d => { let e = i; while (e < d.length - (sums.length ? 1 : 0) && printable(d[e])) e++; return text(d.subarray(i, e), 'latin1') })
          if (new Set(texts).size > 1 || n >= 3) { out.push({ at: i, size: max === min ? n : null, guess: 'text', values: texts.slice(0, 6).map(t => JSON.stringify(t)).join(', '), as: `str(${max === min ? n : 'r => r.len'})`, why: 'printable in every sample' }); i += Math.max(n, 1); if (max !== min) break; continue }
        }
        // a length: equals the number of bytes after it (to the end, or to just before the checksum)
        const after = list.map(d => d.length - i - 1)
        if (col.every((v, k) => v === after[k] || v === after[k] - 1) && distinct.length > 1) {
          out.push({ at: i, size: 1, guess: 'length', values: col.join(', '), as: 'u8', why: col.every((v, k) => v === after[k]) ? 'the number of bytes after it' : 'the number of bytes after it, less one (a checksum at the end)' }); i++; continue
        }
        if (distinct.length === 1) out.push({ at: i, size: 1, guess: 'constant', values: hex(col[0]), as: 'u8', why: `the same in all ${list.length}` })
        else if (col.every((v, k) => k === 0 || v === ((col[k - 1] + 1) & 255))) out.push({ at: i, size: 1, guess: 'counter', values: col.join(', '), as: 'u8', why: 'counts up by one, sample to sample' })
        else if (distinct.length <= Math.max(2, Math.floor(list.length / 2))) out.push({ at: i, size: 1, guess: 'a few values', values: distinct.map(v => hex(v)).join(', '), as: 'u8', why: `${distinct.length} values in ${list.length} samples` })
        else out.push({ at: i, size: 1, guess: 'varies', values: col.slice(0, 6).map(v => hex(v)).join(', '), as: 'u8', why: 'different in most samples' })
        i++
      }
      if (sums.length) out.push({ at: -1, size: 1, guess: 'checksum', values: list.map(d => hex(d[d.length - 1])).slice(0, 6).join(', '), as: `u8.check(${sums[0].algo}())`, why: `${sums[0].algo} of every byte before it, in all ${list.length}` })
      return out
    }
    const q = query(rows)
    // neighbouring constant bytes that read as one bigger number are left as bytes: the person (or the agent) decides
    return Object.assign(q, {
      suggest: () => rows().filter(r => r.guess !== 'varies').map(r => ({ at: r.at, as: r.as, name: { constant: `c${r.at}`, counter: `seq`, length: 'len', text: 'text', checksum: 'sum', 'a few values': `kind${r.at}` }[r.guess] || `f${r.at}`, why: `${r.guess}: ${r.why}` })),
    })
  }

  // a first grammar from what was found: a head, records of the best stride, a tail
  function draft(source, o = {}) {
    const d = source.data()
    const ex = explore(source)
    const s = (ex.strides().run()[0]) || null
    const lines = []
    let comp
    if (!s) {
      lines.push(`struct('Draft', { head: bytes(${Math.min(64, d.length)}), rest: rest() })`)
      comp = struct('Draft', { head: bytes(Math.min(64, d.length)), rest: rest() })
    } else {
      const stride = s.stride
      // where the records start: the smallest head that leaves whole records to the end
      let head = (d.length % stride)
      const cols = [], fields = {}
      const nrec = Math.floor((d.length - head) / stride)
      for (let c = 0; c < stride;) {
        const col = k => Array.from({ length: Math.min(nrec, 256) }, (_, i) => d[head + i * stride + c + k])
        const printable = Array.from({ length: Math.min(8, stride - c) }, (_, k) => col(k).every(b => b === 0 || (b >= 0x20 && b < 0x7f))).filter(Boolean).length
        if (printable >= 4 && col(0).some(b => b >= 0x41)) {
          let n = 0
          while (c + n < stride && col(n).every(b => b === 0 || (b >= 0x20 && b < 0x7f))) n++
          fields[`f${c.toString(16)}`] = str(n).untilNul(); cols.push(`f${c.toString(16)}: str(${n}).untilNul()`); c += n; continue
        }
        if (c + 4 <= stride && c % 4 === 0) { fields[`f${c.toString(16)}`] = u32.le; cols.push(`f${c.toString(16)}: u32.le`); c += 4; continue }
        if (c + 2 <= stride && c % 2 === 0) { fields[`f${c.toString(16)}`] = u16.le; cols.push(`f${c.toString(16)}: u16.le`); c += 2; continue }
        fields[`f${c.toString(16)}`] = u8; cols.push(`f${c.toString(16)}: u8`); c += 1
      }
      const Rec = struct('Rec', fields)
      comp = struct('Draft', { ...(head ? { head: bytes(head) } : {}), records: array(Rec).count(nrec) })
      lines.push(`const Rec = struct('Rec', { ${cols.join(', ')} })`)
      lines.push(`const Draft = struct('Draft', { ${head ? `head: bytes(${head}), ` : ''}records: array(Rec).count(${nrec}) })`)
    }
    return { grammar: comp, code: () => lines.join('\n'), stride: s }
  }

  // --- scan: known things inside other things ------------------------------------------------------------------------------
  const SIGNATURES = []
  function signature(kind, o) {
    if (!o || o.magic === undefined) fail(`scan.signature('${kind}', { magic, grammar?, size?, align? })`)
    SIGNATURES.push({ kind, magic: asBytes(o.magic), grammar: o.grammar || null, size: o.size || null, align: o.align || 1, at: o.at || 0, doc: o.doc })
  }
  const elfSize = h => { const x = h.run(); return Math.max(x.header.shoff + x.header.shnum * x.header.shentsize, 64) }
  function builtins() {
    if (SIGNATURES.length) return
    const Fm = FORMATS
    signature('gzip', { magic: [0x1f, 0x8b, 0x08], grammar: Fm.gzip })
    signature('png', { magic: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], grammar: Fm.png })
    signature('elf', { magic: [0x7f, 0x45, 0x4c, 0x46], grammar: struct('ElfHead', { ident: Fm.ElfIdent, header: Fm.ElfHeader }), size: elfSize })
    signature('zip entry', { magic: 'PK\x03\x04', grammar: Fm.ZipLocal, size: h => { const x = h.run(); return 30 + x.nameLen + x.extraLen + x.csize } })
    signature('zip end', { magic: 'PK\x05\x06', grammar: Fm.ZipEnd })
    signature('escpr job', { magic: [0, 0, 0, 0x1b, 0x01, 0x40, 0x45, 0x4a, 0x4c], grammar: Fm.escpr })
    signature('pcap', { magic: [0xd4, 0xc3, 0xb2, 0xa1] }); signature('pcapng', { magic: [0x0a, 0x0d, 0x0d, 0x0a] })
    signature('jpeg', { magic: [0xff, 0xd8, 0xff] }); signature('pdf', { magic: '%PDF-' })
    signature('xz', { magic: [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00] }); signature('7z', { magic: [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c] })
    signature('bzip2', { magic: 'BZh9' }); signature('zstd', { magic: [0x28, 0xb5, 0x2f, 0xfd] })
    signature('squashfs', { magic: 'hsqs' }); signature('uImage', { magic: [0x27, 0x05, 0x19, 0x56] })
    signature('dtb', { magic: [0xd0, 0x0d, 0xfe, 0xed] }); signature('cpio', { magic: '070701' }); signature('sqlite', { magic: 'SQLite format 3\x00' })
  }
  // what scan() finds: { at, kind, issues, size, ok }, and decode(grammar?) for the bytes it found
  const FOUND = new WeakMap()
  class Found {
    get __fmt_row() { return true }
    bytes() { const f = FOUND.get(this); return this.size ? f.source.slice(this.at, this.size) : f.piece }
    decode(g) { const f = FOUND.get(this); return decode(this.bytes(), g || f.sig.grammar || fail(`${this.kind} has no grammar here; give one: found.decode(grammar).`)) }
  }
  function scan(x, o = {}) {
    builtins()
    const source = sourceOf(x)
    return query(() => {
      const d = source.data(), out = []
      const sigs = o.only ? SIGNATURES.filter(s => o.only.includes(s.kind)) : SIGNATURES
      for (const s of sigs) {
        const m = s.magic
        for (let i = s.at; i + m.length <= d.length; i += s.align) {
          if (d[i] !== m[0]) continue
          let ok = true
          for (let k = 1; k < m.length; k++) if (d[i + k] !== m[k]) { ok = false; break }
          if (!ok) continue
          const part = Object.assign(new Found(), { at: i, kind: s.kind })
          const piece = source.from(i)
          if (s.grammar) {
            try {
              const h = decode(piece, s.grammar)
              const r = (h.__self || h).result()
              part.issues = r.ctx.issues.length
              part.size = s.size ? s.size(h) : r.node.e - r.node.s
              part.ok = part.issues === 0
            } catch (e) { part.ok = false; part.error = e.message }
          }
          FOUND.set(part, { source, piece, sig: s })
          out.push(part)
          if (out.length >= (o.limit || 5000)) break
        }
      }
      return out.sort((a, b) => a.at - b.at)
    })
  }
  scan.signature = signature
  scan.signatures = () => { builtins(); return SIGNATURES.map(s => ({ kind: s.kind, magic: toHex(s.magic, ' '), grammar: s.grammar ? s.grammar.label() : null })) }

  // --- frames: a byte stream cut into messages ---------------------------------------------------------------------------
  // A framing says where the messages are and how their bodies are stuffed: framing.delimited(byte, codec) (runs between
  // delimiter bytes) or framing.between(start, end, codec) (a start byte, the body, an end byte; what's outside is
  // reported). slip(), cobs(), hdlc() and stx() are these with the usual bytes. wrap(body) builds a frame. Without a
  // framing, frames() reads the grammar again and again, and looks for its magic after a bad frame.
  const named = (f, name) => Object.freeze({ ...f, name })
  const framing = new Proxy({
    delimited(byte, codec = null, o = {}) {
      if (typeof byte !== 'number') fail('framing.delimited(byte, codec?): the byte between frames, then how bodies are stuffed (FMT.slip(), …).')
      const lead = o.lead !== false
      return Object.freeze({
        __framing: true, name: `delimited by ${hex(byte)}`, codec,
        split(d) {
          const out = []
          let start = 0
          for (let i = 0; i <= d.length; i++) {
            if (i < d.length && d[i] !== byte) continue
            if (i > start) out.push({ part: 'frame', at: start, size: i - start, raw: d.subarray(start, i) })
            start = i + 1
          }
          return out
        },
        wrap(body) { const b = codec ? asBytes(codec.encode(asBytes(body))) : asBytes(body); return src.bytes(Uint8Array.from([...(lead ? [byte] : []), ...b, byte]), { name: 'a frame' }) },
      })
    },
    between(start, end, codec = null) {
      if (typeof start !== 'number' || typeof end !== 'number') fail('framing.between(start, end, codec?): the byte that starts a frame, the byte that ends it, then how bodies are stuffed.')
      return Object.freeze({
        __framing: true, name: `between ${hex(start)} and ${hex(end)}`, codec,
        split(d) {
          const out = []
          let i = 0
          while (i < d.length) {
            const s = d.indexOf(start, i)
            if (s < 0) { out.push({ part: 'between', at: i, size: d.length - i, why: `${d.length - i} byte${d.length - i > 1 ? 's' : ''} after the last frame` }); break }
            if (s > i) out.push({ part: 'between', at: i, size: s - i, why: `${s - i} byte${s - i > 1 ? 's' : ''} between frames` })
            const e = d.indexOf(end, s + 1), again = d.indexOf(start, s + 1)
            if (e < 0) { out.push({ part: 'between', at: s, size: d.length - s, why: 'a start with no end' }); break }
            if (again >= 0 && again < e) { out.push({ part: 'between', at: s, size: again - s, why: 'a start, then another start before the end' }); i = again; continue }
            out.push({ part: 'frame', at: s, size: e + 1 - s, raw: d.subarray(s + 1, e) })
            i = e + 1
          }
          return out
        },
        wrap(body) { const b = codec ? asBytes(codec.encode(asBytes(body))) : asBytes(body); return src.bytes(Uint8Array.from([start, ...b, end]), { name: 'a frame' }) },
      })
    },
    slip() { return named(framing.delimited(0xc0, FMT.slip()), 'slip') },
    cobs() { return named(framing.delimited(0x00, FMT.cobs(), { lead: false }), 'cobs') },
    hdlc() { return named(framing.delimited(0x7e, FMT.hdlc()), 'hdlc') },
    stx(o = {}) {
      const start = o.start ?? 0x02, end = o.end ?? 0x03
      const codec = o.escape === undefined ? null : FMT.escaped({ escape: o.escape, xor: o.xor ?? 0x80, special: o.special || [start, end, o.escape] })
      return named(framing.between(start, end, codec), 'stx')
    },
  }, {
    get(t, k) {
      if (typeof k === 'symbol' || k in t) return t[k]
      if (k === 'then' || k === 'toJSON' || k.startsWith('__')) return undefined
      fail(`There is no framing.${k}.${didYouMean(k, Object.keys(t))}`, 'Framings: framing.delimited(byte, codec), framing.between(start, end, codec), and slip(), cobs(), hdlc(), stx({ start, end, escape, xor }).')
    },
  })
  function frames(x, grammar, o = {}) {
    if (grammar && !grammar.__fmt_comp && isPlainObject(grammar)) { o = grammar; grammar = null }
    if (!grammar && !o.framing) fail('frames(source, grammar, { framing, between, resync, max }): what each frame is (or a framing, to get the bodies as bytes).')
    if (grammar && !grammar.__fmt_comp) fail('frames(source, grammar, …): the grammar is a component, like struct(…).')
    if (o.framing && !o.framing.__framing) fail('frames(…, { framing }): a framing is framing.stx(…), framing.slip(), framing.delimited(byte, codec) …')
    if (o.between && !o.between.__fmt_comp) fail('frames(…, { between }): a grammar for the bytes between frames, like enumOf(u8, { ack: 6, nak: 0x15 }).')
    grammar = grammar || bytes()
    const source = sourceOf(x)
    return query(() => framesOf(source.data(), grammar, o, 0))
  }
  // frames of bytes d (at `base` in a longer stream): rows { n, at, size, part, ok, …fields, issue }
  function framesOf(d, grammar, o, base) {
    const out = [], max = o.max || 100000
    const decodeRow = (part, at, size, body, g) => {
      const h = decode(src.bytes(body, { name: `${part} at ${hex(at)}` }), g)
      const r = (h.__self || h).result()
      return frameRow(out.length, at, size, part, r)
    }
    if (o.framing) {
      for (const it of o.framing.split(d)) {
        if (out.length >= max) break
        const at = base + it.at
        if (it.part === 'frame') {
          const body = o.framing.codec ? asBytes(o.framing.codec.decode(it.raw)) : it.raw
          out.push(decodeRow('frame', at, it.size, body, grammar))
        } else if (o.between) {
          const row = decodeRow('between', at, it.size, d.subarray(it.at, it.at + it.size), o.between)
          out.push(row)
        } else out.push({ n: out.length + 1, at, size: it.size, part: 'between', ok: false, bytes: toHex(d.subarray(it.at, Math.min(it.at + it.size, it.at + 16)), ' '), issue: it.why })
      }
      return out
    }
    const first = innerOf(grammar)
    const sync = first instanceof F.Struct ? (() => { const f = first.fields()[0]; const c = f && innerOf(f[1]); return c && c.kind === 'magic' ? c.bytes : null })() : null
    let p = o.from || 0
    const skip = (from, to, why) => out.push({ n: out.length + 1, at: base + from, size: to - from, part: 'between', ok: false, bytes: toHex(d.subarray(from, Math.min(to, from + 16)), ' '), issue: why })
    const stream = new Stream(d, { name: 'frames' })
    while (p < d.length && out.length < max) {
      if (sync) {
        let next = p
        while (next + sync.length <= d.length && !sync.every((b, k) => d[next + k] === b)) next++
        if (next + sync.length > d.length) { if (next > p) skip(p, d.length, 'no sync before the end'); break }
        if (next > p) skip(p, next, `${next - p} bytes before the next sync`)
        p = next
      }
      const ctx = new Ctx()
      const cur = new Cursor(stream, p)
      let node
      try { node = read(grammar, cur, new Scope({ ctx, path: grammar.name || 'frame' }), grammar.name || 'frame', grammar.name || 'frame') }
      catch (e) { if (!(e instanceof Short)) throw e; node = e.partial || { v: null, s: p, e: d.length } }
      const row = frameRow(out.length, base + p, cur.pos - p, 'frame', { node, ctx, stream })
      out.push(row)
      if (!row.ok && o.resync !== 'none') p = p + 1          // a bad frame: look for the next sync after its first byte
      else p = Math.max(cur.pos, p + 1)
    }
    return out
  }
  function frameRow(i, at, size, part, res) {
    const v = res.node.v
    const issues = res.ctx.issues
    const row = { n: i + 1, at, size, part, ok: issues.length === 0 }
    if (isPlainObject(v)) for (const [k, x] of Object.entries(v)) row[k] = x
    else row.value = v
    if (issues.length) row.issue = issues.map(x => `${x.path.split('.').pop()}: ${x.message}`).join('; ')
    return row
  }

  // --- session: a format described step by step, kept in the bench's state ------------------------------------------------
  // Every step is an action (<name>/define …), so the person (selecting bytes in a hex tile) and the agent (eval) go
  // through the same dispatch: History shows them with who and why, and they can be undone.
  const REDUCERS = {
    define: (s, a) => ({ ...s, defs: [...(s.defs || []).filter(d => !(d.target === (a.target || 'root') && d.at === a.at)), { at: a.at, as: a.as, name: a.name, target: a.target || 'root' }].sort((x, y) => x.target < y.target ? -1 : x.target > y.target ? 1 : x.at - y.at) }),
    remove: (s, a) => ({ ...s, defs: (s.defs || []).filter(d => !(d.target === (a.target || 'root') && d.at === a.at)) }),
    rename: (s, a) => ({ ...s, defs: (s.defs || []).map(d => d.target === (a.target || 'root') && d.at === a.at ? { ...d, name: a.name } : d) }),
    type: (s, a) => ({ ...s, types: { ...(s.types || {}), [a.name]: { size: a.size } } }),
    note: (s, a) => ({ ...s, notes: [...(s.notes || []), { at: a.at, text: a.text }] }),
    clear: (s) => ({ defs: [], types: {}, notes: [] }),
  }
  const SESSIONS = {}
  const NAMES = Object.keys(FMT)
  function compile(code, types) {
    const T = name => {
      if (!types[name]) fail(`There is no session type '${name}'.${didYouMean(name, Object.keys(types))}`)
      return types[name]
    }
    try { return Function(...NAMES, 'T', `'use strict'; return (${code})`)(...NAMES.map(n => FMT[n]), T) }
    catch (e) { fail(`'${code}' is not a component: ${e.message}`) }
  }
  function codeOf(c) {
    if (typeof c === 'string') return c
    if (!c || !c.__fmt_comp) fail('define(component or code text, name): a component like u16.le, or code text like "u32.le.unix()".')
    if (c.__session_type) return `T('${c.__session_type}')`
    const a = c.a || {}
    const plain = Object.keys(a).filter(k => a[k] !== undefined && !['endian'].includes(k))
    let out = null
    const k = c.kind
    if (k === 'int') out = c.typeName + (a.endian ? '.' + a.endian : '')
    else if (k === 'float') out = c.typeName + (a.endian ? '.' + a.endian : '')
    else if (k === 'bytes' && typeof c.n === 'number') out = `bytes(${c.n})`
    else if (k === 'str' && typeof c.n === 'number') out = `str(${c.n}${c.enc !== 'ascii' ? `, '${c.enc}'` : ''})`
    else if (k === 'magic') out = `magic([${Array.from(c.bytes).join(', ')}])`
    else if (k === 'array' && c.mode && c.elem) {
      const m = c.mode, e = codeOf(c.elem)
      const n = v => typeof v === 'function' ? String(v) : JSON.stringify(v)
      out = m.count !== undefined ? `array(${e}).count(${n(m.count)})` : m.untilEnd ? `array(${e}).untilEnd()` : null
    }
    if (!out || plain.some(x => x !== 'doc')) fail(`This component can't be written down as code by itself: ${c.label()}.`, 'Give define() the code text instead, like "u32.le.unix()" or "array(T(\'Rec\')).count(r => r.count)".')
    return out
  }
  function sessionGrammar(name, st, source, extra) {
    const defs = [...(st.defs || []), ...(extra || [])]
    const types = {}
    // types first (they're used by root definitions), each with its fields at their offsets and gaps as bytes
    const build = (target, size, label) => {
      const mine = defs.filter(d => d.target === target).sort((a, b) => a.at - b.at)
      const fields = {}
      let pos = 0
      for (const d of mine) {
        if (d.at > pos) { fields[`gap_${pos.toString(16)}`] = bytes(d.at - pos).note('not described yet'); pos = d.at }
        if (d.at < pos) continue                                  // overlapping definitions: the first wins
        const comp = compile(d.as, types)
        let fname = d.name || `at_${d.at.toString(16)}`
        if (fields[fname]) fname = `${fname}_${d.at.toString(16)}`
        fields[fname] = comp
        const n = fixedOf(comp)
        pos = n === null ? Infinity : pos + n
      }
      if (size !== undefined && pos < size) fields[`gap_${pos.toString(16)}`] = bytes(size - pos).note('not described yet')
      if (size === undefined && pos !== Infinity) fields.rest = rest().note('not described yet')
      return struct(label, fields)
    }
    for (const [t, info] of Object.entries(st.types || {})) types[t] = build(t, info.size, t)
    for (const [t, info] of Object.entries(st.types || {})) types[t] = build(t, info.size, t)    // again: types may use types
    return build('root', undefined, name)
  }
  function session(name, x, o = {}) {
    if (typeof name !== 'string' || !/^[A-Za-z_$][\w$]*$/.test(name)) fail("session(name, source): the name is a JavaScript name (it's a slice of the bench's state).")
    const source = sourceOf(x)
    let local = { defs: [], types: {}, notes: [] }, alone = false      // alone: not in a bench, so kept here
    if (!SESSIONS[name]) {
      SESSIONS[name] = true
      if (global.ui && global.ui.slice) {
        try {
          global.ui.slice(name, { initial: { defs: [], types: {}, notes: [] }, reducers: REDUCERS, doc: o.doc || `A format described step by step: ${source.desc}.` })
        } catch (e) { if (!/already a slice/.test(e.message)) throw e }
      }
    }
    const state = () => {
      if (alone) return local
      try { const s = global.ui && global.ui.state ? global.ui.state()[name] : null; return s && s.defs ? s : local } catch (e) { return local }
    }
    const send = (action, why) => {
      action = { ...action, type: `${name}/${action.type}` }
      if (typeof global.dispatch === 'function' && !alone) {
        try { const out = global.dispatch(action, why ? { why } : undefined); if (global.__ninq_reset_state) global.__ninq_reset_state(); return out }
        catch (e) { if (!/works in a bench/i.test(e.message)) throw e; alone = true }
      }
      local = REDUCERS[action.type.split('/')[1]](local, action)
      return { local: true }
    }
    const grammar = (extra) => sessionGrammar(name, state(), source, extra)
    const at = (target) => off => ({
      define(comp, fname, how = {}) { const code = codeOf(comp); compile(code, {}); return send({ type: 'define', at: pos(off, 'at(offset)'), as: code, name: fname || null, target }, how.why) },
      remove(how = {}) { return send({ type: 'remove', at: pos(off, 'at(offset)'), target }, how.why) },
      rename(fname, how = {}) { return send({ type: 'rename', at: pos(off, 'at(offset)'), name: fname, target }, how.why) },
    })
    const s = {
      name,
      at: at('root'),
      type: t => ({ at: at(t) }),
      struct(t, size, how = {}) {
        send({ type: 'type', name: t, size }, how.why)
        return makeTypeRef(t)
      },
      note(at0, textOrValue) { return send({ type: 'note', at: typeof at0 === 'number' ? at0 : String(at0), text: typeof textOrValue === 'string' ? textOrValue : JSON.stringify(textOrValue) }) },
      grammar: () => grammar(),
      decode: () => decode(source, grammar()),
      code() {
        const st = state()
        const lines = []
        for (const [t, info] of Object.entries(st.types || {})) {
          const mine = (st.defs || []).filter(d => d.target === t)
          lines.push(`const ${t} = struct('${t}', { ${mine.map(d => `${d.name || 'at_' + d.at.toString(16)}: ${d.as.replace(/T\('(\w+)'\)/g, '$1')}`).join(', ')} })   // ${info.size} bytes`)
        }
        const mine = (st.defs || []).filter(d => d.target === 'root')
        lines.push(`const ${name[0].toUpperCase() + name.slice(1)} = struct('${name}', { ${mine.map(d => `${d.name || 'at_' + d.at.toString(16)}: ${d.as.replace(/T\('(\w+)'\)/g, '$1')}`).join(', ')} })`)
        return lines.join('\n')
      },
      log: () => (state().defs || []).map(d => ({ ...d })),
      coverage() {
        const h = decode(source, grammar())
        const leaves = h.leaves()
        const gaps = leaves.filter(l => /(^|\.)gap_|(^|\.)rest$/.test(l.path)).filter(l => l.end > l.start).map(l => ({ from: l.start, to: l.end, size: l.end - l.start }))
        const size = source.size()
        const undescribed = gaps.reduce((a, g) => a + g.size, 0)
        return { size, described: size - undescribed, gaps }
      },
      // a preview: the grammar with these definitions added, decoded; nothing is kept
      try(fn) {
        const extra = []
        const fake = {
          at: off => ({ define: (comp, fname) => extra.push({ at: Number(off), as: codeOf(comp), name: fname || null, target: 'root' }) }),
          type: t => ({ at: off => ({ define: (comp, fname) => extra.push({ at: Number(off), as: codeOf(comp), name: fname || null, target: t }) }) }),
        }
        fn(fake)
        const h = decode(source, grammar(extra))
        const values = []
        for (const e of extra) {
          const fname = e.name || `at_${e.at.toString(16)}`
          for (const l of h.leaves()) if (l.path.endsWith('.' + fname) || l.path.includes('.' + fname + '.') || l.path.includes('.' + fname + '[')) { values.push(l.value); if (values.length >= 50) break }
        }
        const nums = values.filter(v => typeof v === 'number')
        const shape = nums.length ? `${nums.length} values, ${Math.min(...nums)}..${Math.max(...nums)}${nums.length > 2 ? (isSmooth(nums) ? ', smooth' : ', jumpy') : ''}` : `${values.length} values`
        return { values: values.map(v => jsonify(v)), issues: (h.__self || h).issues().map(i => i.message), shape }
      },
      undo: () => global.workspace && global.workspace.undo ? global.workspace.undo() : fail('undo() works in a bench (workspace.undo()).'),
    }
    function makeTypeRef(t) {
      const st = state()
      const size = (st.types && st.types[t] && st.types[t].size) || 0
      const ref = struct(t, size ? { all: bytes(size) } : {})
      return new Proxy(ref, { get(target, k) { if (k === '__session_type') return t; return target[k] } })
    }
    return F.strictly(`The session ${name}`, s)
  }
  const isSmooth = xs => { let jumps = 0; const range = Math.max(...xs) - Math.min(...xs) || 1; for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i] - xs[i - 1]) > range / 3) jumps++; return jumps <= xs.length / 10 }

  // --- exports: Kaitai Struct and C ---------------------------------------------------------------------------------------
  function ksExpr(fn) {
    if (typeof fn === 'number') return fn
    if (typeof fn === 'string') return fn
    if (typeof fn !== 'function') return null
    let body = String(fn).replace(/^\s*\(?\s*r\s*\)?\s*=>\s*/, '').trim()
    if (body.startsWith('{')) return null
    body = body.replace(/r\.\$last\./g, '_.').replace(/r\.\$up\./g, '_parent.').replace(/r\.\$root\./g, '_root.').replace(/r\.\$io\.size/g, '_io.size').replace(/\br\./g, '')
      .replace(/===/g, '==').replace(/!==/g, '!=').replace(/&&/g, ' and ').replace(/\|\|/g, ' or ').replace(/'([^']*)'/g, '"$1"')
    if (/=>|\$|\(\s*\)|\bnew\b|\bfunction\b|\.map\b|\.filter\b|\.find\b|\.includes\b/.test(body)) return null
    return body.replace(/\s+/g, ' ')
  }
  function toKaitai(comp, o = {}) {
    const root = innerOf(comp)
    const types = new Map(), enums = new Map(), notes = []
    const snake = s => String(s).replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9_]/g, '_')
    const typeOf = (c, attr, where) => {
      const x = innerOf(c)
      if (!x) return {}
      const e = c.a.endian || x.a.endian
      if (x.kind === 'int') return { type: (x.signed ? 's' : 'u') + (x.bits / 8) + (x.bits > 8 ? (e || '') : '') }
      if (x.kind === 'float') return { type: 'f' + (x.bits / 8) + (e || '') }
      if (x.kind === 'enum' || x.kind === 'flags') {
        const name = snake(where) + (x.kind === 'flags' ? '_flags' : '')
        enums.set(name, Object.fromEntries(Object.entries(x.vals).map(([k, v]) => [v, snake(k)])))
        return { ...typeOf(x.base, attr, where), ...(x.kind === 'enum' ? { enum: name } : {}) }
      }
      if (x.kind === 'magic') return { contents: Array.from(x.bytes) }
      if (x.kind === 'bytes') return x.n === undefined ? { 'size-eos': true } : { size: ksExpr(x.n) ?? (notes.push(`${where}: size ${String(x.n)}`), 0) }
      if (x.kind === 'str') return x.o.until === 0 ? { type: 'strz', encoding: x.enc.toUpperCase() } : x.n === undefined ? { type: 'str', 'size-eos': true, encoding: x.enc.toUpperCase() } : { type: 'str', size: ksExpr(x.n) ?? 0, encoding: x.enc.toUpperCase() }
      if (x.kind === 'pad') return { size: typeof x.n === 'number' ? x.n : ksExpr(x.n) }
      if (x.kind === 'struct') { visit(x); return { type: snake(x.name) } }
      if (x.kind === 'array') {
        const m = x.mode || {}, inner = typeOf(x.elem, attr, where)
        if (m.count !== undefined) return { ...inner, repeat: 'expr', 'repeat-expr': ksExpr(m.count) ?? (notes.push(`${where}: count ${String(m.count)}`), 0) }
        if (m.untilEnd) return { ...inner, repeat: 'eos' }
        if (m.until) return { ...inner, repeat: 'until', 'repeat-until': (ksExpr(m.until) || '').replace(/\$last\./g, '_.') || (notes.push(`${where}: until ${String(m.until)}`), 'true') }
        return inner
      }
      if (x.kind === 'choice') {
        const on = typeof x.on === 'string' ? x.on : ksExpr(x.on)
        if (!on) { notes.push(`${where}: chooses by ${String(x.on)}`); return {} }
        const cases = {}
        for (const [k, v] of x.cases) { const t = typeOf(v, attr, `${where}_${k}`); if (t.type) cases[/^\d+$/.test(k) ? Number(k) : `"${k}"`] = t.type }
        if (x.def) { const t = typeOf(x.def, attr, `${where}_default`); if (t.type) cases._ = t.type }
        return { type: { 'switch-on': on, cases } }
      }
      notes.push(`${where}: ${x.label()} has no Kaitai equivalent here`)
      return {}
    }
    const seqOf = s => s.fields().map(([n, c]) => {
      const out = { id: snake(n) }
      const x = c instanceof F.At ? c : null
      if (x) { notes.push(`${s.name}.${n}: positioned (at): written as an instance`); return null }
      Object.assign(out, typeOf(c, {}, `${s.name}_${n}`))
      if (c.a.size !== undefined) out.size = typeof c.a.size === 'number' ? c.a.size : ksExpr(c.a.size) ?? (notes.push(`${s.name}.${n}: size ${String(c.a.size)}`), 0)
      if (c.kind === 'when') out.if = ksExpr(c.cond)
      const d = docOf(c)
      if (d && d.summary) out.doc = d.summary
      return out
    }).filter(Boolean)
    const instancesOf = s => {
      const out = {}
      for (const [n, c] of s.fields()) {
        if (!(c instanceof F.At)) continue
        const pos = ksExpr(c.pos)
        if (!pos) { notes.push(`${s.name}.${n}: position ${String(c.pos)}`); continue }
        out[snake(n)] = { pos, ...typeOf(c.comp, {}, `${s.name}_${n}`) }
      }
      return out
    }
    function visit(s) {
      if (!s.name || types.has(snake(s.name))) return
      types.set(snake(s.name), null)
      const e = typeof s.a.endian === 'string' ? s.a.endian : null
      const inst = instancesOf(s)
      types.set(snake(s.name), { ...(e ? { meta: { endian: e } } : {}), seq: seqOf(s), ...(Object.keys(inst).length ? { instances: inst } : {}), ...(docOf(s) && docOf(s).summary ? { doc: docOf(s).summary } : {}) })
    }
    if (!(root && root.kind === 'struct')) fail('toKaitai(grammar): the grammar is a struct.')
    visit(root)
    const top = types.get(snake(root.name))
    types.delete(snake(root.name))
    const ksy = { meta: { id: snake(root.name), ...(top.meta || {}) }, ...(top.doc ? { doc: top.doc } : {}), seq: top.seq, ...(top.instances ? { instances: top.instances } : {}), ...(types.size ? { types: Object.fromEntries(types) } : {}), ...(enums.size ? { enums: Object.fromEntries(enums) } : {}) }
    const yaml = toYaml(ksy)
    return { yaml, notes, toString: () => yaml }
  }
  function toYaml(v, ind = '') {
    const key = k => /^[A-Za-z_][\w-]*$/.test(k) || /^-?\d+$/.test(k) ? k : JSON.stringify(k)
    const scalar = x => typeof x === 'string' ? (/^[\w.\- ]+$/.test(x) && !/^(true|false|null|yes|no|\d.*)$/i.test(x) && !x.includes(': ') ? x : JSON.stringify(x)) : JSON.stringify(x)
    if (Array.isArray(v)) {
      if (v.every(x => typeof x !== 'object')) return `[${v.map(scalar).join(', ')}]`
      return '\n' + v.map(x => `${ind}- ${toYaml(x, ind + '  ').replace(/^\n\s*/, '')}`).join('\n')
    }
    if (v && typeof v === 'object') {
      const lines = Object.entries(v).filter(([, x]) => x !== undefined && x !== null).map(([k, x]) => {
        const s = toYaml(x, ind + '  ')
        return `${ind}${key(k)}:${s.startsWith('\n') ? s : ' ' + s}`
      })
      return '\n' + lines.join('\n')
    }
    return scalar(v)
  }
  function toC(comp) {
    const out = [], seen = new Set()
    const ctype = (c, name) => {
      const x = innerOf(c)
      if (!x) return null
      if (x.kind === 'int') return [`${x.signed ? 'int' : 'uint'}${x.bits}_t`, '']
      if (x.kind === 'float') return [x.bits === 32 ? 'float' : 'double', '']
      if (x.kind === 'enum' || x.kind === 'flags') return ctype(x.base, name)
      if ((x.kind === 'bytes' || x.kind === 'str' || x.kind === 'pad' || x.kind === 'magic') && fixedOf(x) !== null) return [x.kind === 'str' ? 'char' : 'uint8_t', `[${fixedOf(x)}]`]
      if (x.kind === 'array' && x.mode && typeof x.mode.count === 'number') { const t = ctype(x.elem, name); return t && [t[0], `${t[1]}[${x.mode.count}]`] }
      if (x.kind === 'struct' && x.name) { emit(x); return [`struct ${x.name}`, ''] }
      return null
    }
    function emit(s) {
      if (seen.has(s.name)) return
      seen.add(s.name)
      const lines = []
      for (const [n, c] of s.fields()) {
        const t = ctype(c, n)
        if (!t) { lines.push(`    /* ${n}: ${c.label()} is not a fixed-size C type */`); continue }
        const d = docOf(c)
        lines.push(`    ${t[0]} ${n}${t[1]};${d && d.summary ? `  /* ${d.summary.replace(/\*\//g, '')} */` : ''}`)
      }
      const e = typeof s.a.endian === 'string' ? ` /* ${s.a.endian === 'le' ? 'little' : 'big'}-endian */` : ''
      out.push(`struct __attribute__((packed)) ${s.name} {${e}\n${lines.join('\n')}\n};`)
    }
    const root = innerOf(comp)
    if (!root || root.kind !== 'struct' || !root.name) fail('toC(grammar): a named struct.')
    emit(root)
    return out.join('\n\n')
  }

  F.framesOf = framesOf
  const TOOLS = { explore, scan, frames, framing, session, toKaitai, toC, signatures: scan.signatures }
  Object.assign(FMT, TOOLS)
  global.__ninq_modules['ninq/fmt/tools'] = TOOLS
})(globalThis)
