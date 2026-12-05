// bad
// A script that does not parse, for workspace.write() and workspace.edit().
import { ui } from 'ninq/ui'

export default ui.bench('wsprobe', { listing: ui.table().of([) })
