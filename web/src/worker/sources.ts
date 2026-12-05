// The original's JavaScript, as text: loaded into QuickJS unchanged (Section 15 of the guide).
import prelude from '@binq/js/prelude.js?raw'
import acorn from '@ninq/js/vendor/acorn.js?raw'
import rewrite from '@ninq/js/rewrite.js?raw'
import ninq from '@ninq/js/ninq.js?raw'
import fmt from '@ninq/js/fmt.js?raw'
import fmtFormats from '@ninq/js/fmt_formats.js?raw'
import fmtTools from '@ninq/js/fmt_tools.js?raw'
import ui from '@ninq/js/ui.js?raw'
import store from '@ninq/js/store.js?raw'
import shapes from '@ninq/js/shapes.js?raw'

export const JS = { prelude, acorn, rewrite, ninq, fmt, fmtFormats, fmtTools, ui, store, shapes }

/** NinqHost.context(): after the prelude, in this order. */
export const SCRIPT_LIBS = [acorn, rewrite, ninq, fmt, fmtFormats, fmtTools, ui]
/** Tools: acorn, rewrite.js, store.js, shapes.js in a small context of their own. */
export const TOOL_LIBS = [acorn, rewrite, store, shapes]

const byName = (files: Record<string, string>) =>
  Object.fromEntries(Object.entries(files).map(([path, text]) => [path.split('/').pop()!, text]))

/** tools/ninqlib/presets/*.js by file name ('a-first-bench.js'). */
export const PRESETS: Record<string, string> = byName(
  import.meta.glob('@ninq/presets/*.js', { query: '?raw', import: 'default', eager: true }) as Record<string, string>)

/** tools/ninqlib/examples/lib/*.js: copied into a new state's workspaces/lib, as `ninq ui --seed` does. */
export const LIBS: Record<string, string> = byName(
  import.meta.glob('@ninq/examples/lib/*.js', { query: '?raw', import: 'default', eager: true }) as Record<string, string>)
