// Tomás Rojas, firmware engineer: an image with no symbols. Where is the
// code, which function is where, what does the wire say?
import { ui } from 'ninq/ui'
import { src, frames } from 'ninq/fmt'
import { protoFrame } from 'ninq/fmt/formats'

// what the programmer would flash: no symbols
const image = src.ihex(ui.fixture('formats/proto.hex'))
const proto = bin('demo:proto') // the build it came from, with symbols
const inImage = a => image.map().some(m => a >= m.at && a < m.end)
// each function runs to the next one, or to the end of its record (addresses
// from a binary are '0x…' text)
const starts = proto
  .fns()
  .run()
  .map(f => ({ name: f.name, start: parseInt(f.address, 16) }))
  .sort((a, b) => a.start - b.start)
const recordEnd = a =>
  (image.map().find(m => a >= m.at && a < m.end) || { end: a }).end
const fns = starts.map((f, i) => ({
  ...f,
  size:
    Math.min(
      starts[i + 1] ? starts[i + 1].start : Infinity,
      recordEnd(f.start)
    ) - f.start,
}))
const wire = frames(src.file(ui.fixture('proto-frames.bin')), protoFrame)

export default ui.bench('Firmware: image, functions, wire', {
  memory: ui
    .ranges({
      title: 'Image by address: records, gaps, and the functions on them',
      label: 'name',
      lane: 'lane',
    })
    .of([
      ...image.map().map(m => ({
        name: `${m.size} bytes`,
        start: m.at,
        end: m.end,
        lane: 'records',
      })),
      ...image.gaps().map(g => ({
        name: 'gap',
        start: g.from,
        end: g.to,
        lane: 'gaps',
      })),
      ...fns
        .filter(f => f.size > 0 && inImage(f.start))
        .map(f => ({
          name: f.name,
          start: f.start,
          size: f.size,
          lane: 'functions',
        })),
    ]),
  wire: ui
    .timeline({
      title: 'Frames on the wire, by offset',
      lane: 'cmd',
      label: 'what',
    })
    .of(
      wire
        .select(f => ({
          cmd: f.cmd ?? 'bad',
          start: f.at,
          end: f.at + f.size,
          what: `${f.cmd} ${f.payload ? JSON.stringify(f.payload) : ''}`.trim(),
        }))
        .run()
    ),
  handler: s =>
    proto
      .fn('dispatch')
      .il('hlil')
      .as(ui.listing({ title: 'dispatch(): what each command does' })),
  found: ui
    .badge({ title: 'Every function of the build is in the image?' })
    .of(
      check('Every function of the build is in the image?', () => {
        const missing = fns.filter(f => !inImage(f.start))
        const names = missing.map(f => f.name).join(', ')
        const found = `${fns.length - missing.length} of ${fns.length}`
        return {
          ok: !missing.length,
          why: `${found}, by address${names ? '; missing: ' + names : ''}`,
        }
      })
    ),
})
