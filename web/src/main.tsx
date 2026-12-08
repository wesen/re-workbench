import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'
import '@ninq/ui/app.css'
import './styles/extra.css'
import { store } from './app/store'
import { App } from './ui/App'
import * as bridge from './legacy/bridge'
import { client } from './app/client'
import { followEvents } from './app/follow'
import { restoreAgent } from './app/agentKey'
import { restoreRunner } from './app/runnerPairing'

// for tests and the console, as app.js's window.__ninq
;(window as any).__rewb = { store, S: bridge.S, bridge, client }

restoreRunner()
restoreAgent()
followEvents(store.dispatch)

createRoot(document.getElementById('root')!).render(<Provider store={store}><App /></Provider>)
