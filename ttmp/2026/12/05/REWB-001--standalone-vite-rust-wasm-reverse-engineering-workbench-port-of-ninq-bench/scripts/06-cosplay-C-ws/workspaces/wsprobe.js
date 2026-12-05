// wsprobe
// A bench for the workspace door: two slices, a parameter the script reads, a tile the script makes and a builder.
import { ui } from 'ninq/ui'

const tasks = ui.slice('tasks', {
  initial: [{ id: 1, title: 'one', status: 'todo' }, { id: 2, title: 'two', status: 'done' }],
  reducers: { setStatus: (s, a) => s.map(t => t.id === a.id ? { ...t, status: a.status } : t) },
  docs: { setStatus: 'Moves a task to another column.' },
})
ui.slice('view', { initial: { only: 'all' }, reducers: { set: (s, a) => ({ ...s, only: a.only }) } })
ui.slice('notes', { initial: { motto: 'short' }, reducers: { set: (s, a) => ({ ...s, motto: a.motto }) } })

const which = param.choice('which', ['todo', 'done'], { value: 'todo', doc: 'Which tasks the script lists.' })
const listed = ui.state().tasks.filter(t => t.status === which.value)
const listing = ui.table({ title: 'Tasks' }).of(listed)
const board = s => ui.table({ title: 'Board' }).of(s.tasks.filter(t => s.view.only === 'all' || t.status === s.view.only))

export default ui.bench('wsprobe', { listing, board })
