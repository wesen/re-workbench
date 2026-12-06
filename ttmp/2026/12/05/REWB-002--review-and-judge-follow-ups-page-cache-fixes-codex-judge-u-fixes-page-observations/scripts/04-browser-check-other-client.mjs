// REWB-002 browser check, j7ld: a parameter changed by another client (POST dispatch with another client id): do
// the controls follow, as the tiles do?
// Usage: node 04-browser-check-other-client.mjs <playwright-core dir> <page url (…#dsp)> <screenshot dir>
import { createRequire } from 'node:module'
const [pwDir, url, shots] = process.argv.slice(2)
const { chromium } = createRequire(import.meta.url)(pwDir)
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
await page.goto(url)
await page.waitForFunction(() => document.querySelector('#title')?.textContent?.startsWith('Renaming'), null, { timeout: 30000 })
const controls = () => page.evaluate(() => {
  const g = [...document.querySelectorAll('.group')].find(x => x.querySelector('.tab.active[data-tile="controls"]'))
  return { name: g?.querySelector('input[type=text], input:not([type])')?.value ?? null, preset: g?.querySelector('input[type=range]')?.value ?? null,
    state: (() => { const s = window.__rewb.store.getState(); const n = s.page.name; return JSON.stringify(Object.values(s.bench.queries).find(q => q.originalArgs === n)?.data?.state?.params ?? null) })() }
})
console.log('before:', JSON.stringify(await controls()))
await page.evaluate(() => window.__rewb.client.request('POST', 'ws/dsp/dispatch', { actions: [{ type: 'params/set', name: 'preset', value: 12 }, { type: 'params/set', name: 'name', value: 'Matinee' }], client: 'second' }))
await page.waitForTimeout(1500)
console.log('after another client:', JSON.stringify(await controls()))
await page.screenshot({ path: `${shots}/rewb-002-other-client.png` })
// typing on after Enter: the redraw (params changed) keeps the field's focus and caret
const field = page.locator('.group input[data-n="name"]')
await field.click(); await field.press('Control+a'); await page.keyboard.type('Evening'); await page.keyboard.press('Enter')
await page.waitForTimeout(800)
await page.keyboard.type('!')
console.log('typed after Enter:', await page.locator('.group input[data-n="name"]').inputValue(), '| focused:', await page.evaluate(() => document.activeElement?.dataset?.n ?? null))
await browser.close()
