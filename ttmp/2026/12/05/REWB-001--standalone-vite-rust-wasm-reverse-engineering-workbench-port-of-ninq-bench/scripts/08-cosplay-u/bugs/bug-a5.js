import { ui } from 'ninq/ui'
import { src, decode, bytes, struct, str, u16 } from 'ninq/fmt'
const file = src.file(ui.fixture('formats/logger-dump.bin'))
const F = struct('F', { magic: str(4, 'latin1'), version: u16 }).endian('le')
export default ui.bench('a5', { ok: s => ui.json({ title: 'v' }).of(decode(file, F).run().version), typo: s => decode(file, F).run().verson })
