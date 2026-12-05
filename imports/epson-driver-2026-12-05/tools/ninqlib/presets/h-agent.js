// The agent playground
// The agent on the right has one tool, eval(code), which runs after this script. Ask it a question, or switch it to
// JS and run the code yourself. Everything it changes in the bench is written into this script. Try the prompts below.
import { ui } from 'ninq/ui'

const b = bin('demo:libtlv@2.4.0')

const prompts = `
# Ask the agent

The agent has one tool: \`eval(code)\`. It can query, add tiles, select, dock, and make new workspaces. Try:

- *"Which functions call memcpy, and where does each length come from?"*
- *"Add a tile with the call graph from OnMessage."*
- *"Is there a copy with no bounds check? Show it."*
- *"Compare this with demo:libtlv@2.4.1 and tell me what changed."*
- *"Rename sub_… to something sensible and explain why."* (proposes; Apply writes it)

## Or run JS yourself (switch the sidebar to JS)

\`\`\`
b.calls(code.call('memcpy', $.dst, $.src, $.len)).select(m => ({ in: m.caller.name, len: m.len.text() }))
\`\`\`
\`\`\`
workspace.addTile('graph', "b.callgraph().edges().as(ui.graph({ dir: 'LR' }))", { dock: 'bottom' })
\`\`\`

The last expression is the result; nodes come back worked out, with their evidence.
`

export default ui.bench('Agent playground: demo:libtlv', {
  about: ui.note(prompts, { title: 'Start here' }),
  fns: b.fns().select(f => ({ name: f.name, size: f.size })).as(ui.table({ title: 'Functions' })),
  code: b.fn('OnMessage').il('hlil').as(ui.listing({ title: 'OnMessage()' })),
}).state({
  layout: {
    split: 'row', sizes: [40, 60],
    children: [
      { tabs: ['about'], active: 'about' },
      { split: 'col', sizes: [35, 65], children: [{ tabs: ['fns'], active: 'fns' }, { tabs: ['code'], active: 'code' }] },
    ],
  },
})
