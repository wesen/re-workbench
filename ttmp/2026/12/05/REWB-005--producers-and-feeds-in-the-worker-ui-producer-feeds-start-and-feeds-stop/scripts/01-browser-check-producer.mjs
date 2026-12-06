// REWB-005 browser check: in 'state' (preset j-state), the button "Read contrast-test.escpr" starts the feed's
// producer; the log tile fills (22 lines, as the original's run) and the status reads done.
// Usage: node 01-browser-check-producer.mjs <playwright-core dir> <page origin> <screenshot dir>
import { createRequire } from 'node:module'
const [pwDir, origin, shots] = process.argv.slice(2)
const { chromium } = createRequire(import.meta.url)(pwDir)
const browser = await chromium.launch()
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
const errors = []
page.on('pageerror', e => errors.push(String(e)))
await page.goto(origin + '#state')
await page.waitForFunction(() => document.querySelector('#title')?.textContent?.startsWith('Widgets'), null, { timeout: 30000 })
await page.waitForTimeout(1000)
const status = () => page.evaluate(() => window.__rewb.client.request('GET', 'ws/state/state').then(r => ({ running: r.state.running, events: (r.state.events || []).length })))
console.log('before:', JSON.stringify(await status()))
const button = page.getByRole('button', { name: /Read contrast-test\.escpr/ })
console.log('button found:', await button.count())
const t0 = Date.now()
await button.click()
await page.waitForFunction(() => window.__rewb.client.request('GET', 'ws/state/state').then(r => r.state.running?.events === 'done'), null, { timeout: 30000, polling: 100 })
console.log('after:', JSON.stringify(await status()), '| took', Date.now() - t0, 'ms')
await page.waitForTimeout(800)
const logRows = await page.evaluate(() => {
  const tab = [...document.querySelectorAll('.tab')].find(t => t.textContent.includes('What the producer read'))
  if (!tab) return 'no log tab'
  if (!tab.classList.contains('active')) tab.click()
  return null
})
await page.waitForTimeout(500)
const rows = await page.evaluate(() => {
  const el = document.querySelector('.tile[data-tile="log"]')
  return el ? { text: el.textContent.slice(0, 160), lines: el.querySelectorAll('tr, .line, .row, li').length } : null
})
console.log('log tile:', logRows ?? JSON.stringify(rows))
await page.screenshot({ path: `${shots}/rewb-005-producer.png` })
console.log('page errors:', errors.length ? errors : 'none')
await browser.close()
