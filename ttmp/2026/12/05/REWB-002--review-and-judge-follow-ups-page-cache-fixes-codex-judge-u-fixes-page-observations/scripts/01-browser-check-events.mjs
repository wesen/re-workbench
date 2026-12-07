// REWB-002 browser check: the page follows the worker's events (Codex finding 2 and poll()'s open).
// Usage: node 01-browser-check-events.mjs <playwright-core dir> <page url> <screenshot dir>
import { createRequire } from 'node:module'
const [pwDir, url, shots] = process.argv.slice(2)
const { chromium } = createRequire(import.meta.url)(pwDir)

const READS_N = `import { ui } from 'ninq/ui'
const n = param.slider('n', { value: 1, min: 1, max: 9 })
export default ui.bench('Reads n', { controls: ui.controls({ title: 'Controls' }), said: ui.note('n is ' + n.value) })
`
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
const log = []
page.on('console', m => { if (m.type() === 'error') log.push(m.text()) })
await page.goto(url)
await page.waitForFunction(() => window.__rewb && document.querySelector('#title')?.textContent !== '…', null, { timeout: 30000 })
const req = (method, path, body) => page.evaluate(([m, p, b]) => window.__rewb.client.request(m, p, b), [method, path, body])
const said = () => page.evaluate(() => [...document.querySelectorAll('.tile, [data-tile]')].map(t => t.textContent).find(x => /n is \d/.test(x))?.match(/n is \d/)?.[0] ?? null)
const until = async (f, want, what) => { for (let i = 0; i < 100; i++) { const v = await f(); if (v === want) return v; await page.waitForTimeout(100) } throw new Error(`${what}: still ${await f()}`) }

const name = 'pe-check-' + Date.now().toString(36)
await req('POST', 'workspaces', { name, source: READS_N })
await page.goto(url.replace(/#.*$/, '') + '#' + name)
console.log('opened:', await until(said, 'n is 1', 'first run'))

// an eval dispatches a change the script reads: the page reloads the bench (before: the tiles stayed at n is 1)
await req('POST', `ws/${name}/eval`, { code: "workspace.dispatch({ type: 'params/set', name: 'n', value: 6 })" })
console.log('after eval dispatch:', await until(said, 'n is 6', 'reload after eval'))
await page.screenshot({ path: `${shots}/rewb-002-after-eval.png` })

// an eval opens another workspace: the page shows it (poll(): open)
await req('POST', `ws/${name}/eval`, { code: "workspaces.open('dsp')" })
const shown = await until(() => page.evaluate(() => window.__rewb.store.getState().page.name), 'dsp', 'open event')
const hash = await until(() => page.evaluate(() => location.hash.split('?')[0]), '#dsp', 'the URL follows')
console.log('after workspaces.open:', shown, hash, 'title:', await page.evaluate(() => document.querySelector('#title')?.textContent))
await page.screenshot({ path: `${shots}/rewb-002-after-open.png` })
console.log('console errors:', log.length ? log : 'none')
await browser.close()
