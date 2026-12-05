// Widgets over the bench's own state
// Not every tile is a query. Here some data is the bench's own state, and the widgets change it: a board of tasks
// (drag a card to another column: its move reducer runs), an inspector over a slice of settings (edit any value: an
// edit/set action, no reducer to write, ↶ undoes it; the image and the icicle follow it), the two captured ESC/P-R jobs
// compared structurally (what the contrast experiment changed), logo.png's pixels unfiltered by this script, the job's
// bytes as an icicle, and a log that a producer fills command by command.
import { ui } from 'ninq/ui'
import { decode, src, toHex, zlib, concat } from 'ninq/fmt'
import { png, escpr } from 'ninq/fmt/formats'

const tasks = ui.slice('tasks', {
  initial: [
    { id: 1, title: 'Decode the ESC/P-R header', status: 'done', area: 'format' },
    { id: 2, title: 'Check every chunk CRC of logo.png', status: 'done', area: 'files' },
    { id: 3, title: 'Find the q setb record', status: 'doing', area: 'format' },
    { id: 4, title: 'Compare the neutral and contrast jobs', status: 'doing', area: 'format' },
    { id: 5, title: 'Name the remaining remote commands', status: 'todo', area: 'protocol' },
    { id: 6, title: 'Write the paper size table', status: 'todo', area: 'docs' },
  ],
  reducers: { move: (s, a) => s.map(t => t.id === a.id ? { ...t, status: a.to } : t) },
  docs: { move: 'Moves a task to another column.' },
})
ui.slice('settings', {
  initial: { image: { zoom: 6, alpha: true }, job: { depth: 3, file: 'contrast-test.escpr' }, note: 'Edit a value: it is kept in the script.' },
  doc: 'Settings the image and the icicle read; the inspector edits them.',
})

// logo.png, unfiltered here: each row starts with a filter type (none, sub, up, average, paeth)
function pixelsOf(name, alpha) {
  const chunks = decode(src.file(ui.fixture(`formats/${name}`)), png).chunks.run()
  const h = chunks[0].data
  const raw = zlib().decode(concat(chunks.filter(c => c.type === 'IDAT').map(c => c.data)))
  const bpp = { gray: 1, rgb: 3, grayAlpha: 2, rgba: 4 }[h.colorType], stride = h.width * bpp
  const out = new Uint8Array(h.height * stride)
  for (let y = 0; y < h.height; y++) {
    const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[y * stride + x - bpp] : 0, b = y ? out[(y - 1) * stride + x] : 0, c = x >= bpp && y ? out[(y - 1) * stride + x - bpp] : 0
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
      out[y * stride + x] = (line[x] + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f]) & 255
    }
  }
  const rgb = alpha || bpp !== 4 ? out : out.filter((v, i) => i % 4 !== 3)
  return { width: h.width, height: h.height, kind: h.colorType, hex: toHex(rgb), palette: bpp === 4 ? (alpha ? 'rgba' : 'rgb') : bpp === 3 ? 'rgb' : 'gray' }
}

// the setup commands of a job, as one object: { 'q setq': { … }, 'j setj': { … }, … }
const job = name => decode(src.file(ui.fixture(`formats/${name}`)), escpr)
const label = x => x.cls ? `${x.cls} ${x.name}` : x.name ? `remote ${x.name}` : x.mode ? `enter ${x.mode}` : x.$type || '?'
const plain = x => JSON.parse(JSON.stringify(x, (k, v) => v instanceof Uint8Array ? toHex(v) : v))
const settingsOf = name => Object.fromEntries(job(name).items
  .where(x => x.params && typeof x.params === 'object' && !(x.params instanceof Uint8Array) && x.params.$type).run()
  .map(x => [label(x), plain(x.params)]))

const events = ui.feed('events', { max: 500 }).doc('What the producer read, a command a line.')
ui.producer(events, emit => {
  job('contrast-test.escpr').items.run().forEach((x, i) => emit({
    seq: i, level: x.cls ? 'info' : x.name ? 'debug' : 'notice',
    message: `${label(x)}${x.params && x.params.$type ? ' ' + JSON.stringify(x.params).slice(0, 80) : ''}`, bytes: x.len ?? null,
  }))
})

export default ui.bench('Widgets over the bench\'s own state', {
  board: ui.board({ title: 'Tasks (drag a card)', column: 'status', columns: ['todo', 'doing', 'done'], id: 'id', on: { move: e => tasks.move({ id: e.id, to: e.to }) },
    doc: 'Cards of the tasks slice; dragging one dispatches tasks/move.' }).of(ui.bind('tasks')),
  settings: ui.inspector({ title: 'Settings (edit them)', open: 2,
    docs: { 'image.zoom': 'Pixels a pixel.', 'image.alpha': 'Draw the alpha channel.', 'job.depth': 'How deep the icicle goes.', 'job.file': 'Which capture the icicle reads.' },
    choices: { 'job.file': ['neutral-header.escpr', 'contrast-test.escpr'] } }).of(ui.bind('settings')),
  changes: ui.structdiff({ title: 'neutral-header → contrast-test: setup commands', doc: 'The parameters of every setup command, aligned by command and field.' })
    .of({ before: settingsOf('neutral-header.escpr'), after: settingsOf('contrast-test.escpr') }),
  image: s => { const px = pixelsOf('logo.png', s.settings.image.alpha); return ui.pixels({ title: `logo.png: ${px.width} × ${px.height}, ${px.kind}, unfiltered`, palette: px.palette, width: px.width, zoom: s.settings.image.zoom }).of(px) },
  bytes: s => job(s.settings.job.file).as(ui.icicle({ title: `${s.settings.job.file}, sized by bytes`, depth: s.settings.job.depth })),
  chunks: decode(src.file(ui.fixture('formats/logo.png')), png).as(ui.sunburst({ title: 'logo.png, sized by bytes', depth: 3 })),
  run: ui.buttons([{ feed: events, label: 'Read contrast-test.escpr' }, { label: 'Clear', do: events.clear() }]),
  log: ui.log({ title: 'What the producer read', time: 'seq', level: 'level', text: 'message' }).of(ui.bind('events')),
}).state({
  layout: {
    split: 'row', sizes: [32, 36, 32],
    children: [
      { split: 'col', sizes: [55, 45], children: [{ tabs: ['board'], active: 'board' }, { tabs: ['settings'], active: 'settings' }] },
      { split: 'col', sizes: [50, 50], children: [{ tabs: ['changes'], active: 'changes' }, { tabs: ['image', 'chunks'], active: 'image' }] },
      { split: 'col', sizes: [42, 10, 48], children: [{ tabs: ['bytes'], active: 'bytes' }, { tabs: ['run'], active: 'run' }, { tabs: ['log'], active: 'log' }] },
    ],
  },
})
