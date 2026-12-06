// REWB-002 browser check, c1rz: with the Script drawer open and not edited, a parameter changed on the page shows
// up in the drawer's .state({…}) without Run or Save.
// Usage: node 03-browser-check-script-drawer.mjs <playwright-core dir> <page url (…#dsp)> <screenshot dir>
import { createRequire } from 'node:module'
const [pwDir, url, shots] = process.argv.slice(2)
const { chromium } = createRequire(import.meta.url)(pwDir)
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
await page.goto(url)
await page.waitForFunction(() => document.querySelector('#title')?.textContent?.startsWith('Renaming'), null, { timeout: 30000 })
await page.click('#toggle-script')
const text = () => page.inputValue('#script-text')
const presetIn = t => (t.match(/preset: (\d+)/) || [])[1] ?? null
console.log('drawer before:', 'preset', presetIn(await text()))
const slider = page.locator('.group input[type=range]').first()
await slider.focus()
await page.keyboard.press('ArrowRight')
await page.keyboard.press('ArrowRight')
let now = null
const want = () => slider.inputValue()
for (let i = 0; i < 50; i++) { now = presetIn(await text()); if (now === await want()) break; await page.waitForTimeout(100) }
console.log('drawer after two ArrowRight:', 'preset', now, '| slider', await slider.inputValue())
await page.screenshot({ path: `${shots}/rewb-002-script-drawer.png` })
await browser.close()
