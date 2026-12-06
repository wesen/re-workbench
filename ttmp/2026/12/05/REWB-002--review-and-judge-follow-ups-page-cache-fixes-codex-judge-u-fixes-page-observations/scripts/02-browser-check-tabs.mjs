// REWB-002 browser check, judge fix 3: at 1280x720 the dsp group holding same/rename/grammar says how many tabs are
// out of view, lists them, and a pick makes that tab active and visible.
// Usage: node 02-browser-check-tabs.mjs <playwright-core dir> <page url (…#dsp)> <screenshot dir>
import { createRequire } from 'node:module'
const [pwDir, url, shots] = process.argv.slice(2)
const { chromium } = createRequire(import.meta.url)(pwDir)
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
await page.goto(url)
await page.waitForFunction(() => document.querySelector('#title')?.textContent?.startsWith('Renaming'), null, { timeout: 30000 })
await page.waitForTimeout(1500)
const groups = await page.evaluate(() => [...document.querySelectorAll('.group')].map(g => {
  const tabs = g.querySelector(':scope > .tabs')
  return { tabs: [...tabs.querySelectorAll(':scope > .tab')].map(t => t.dataset.tile), more: tabs.querySelector('.tabs-more button')?.textContent ?? null,
    strip: Math.round(tabs.getBoundingClientRect().width), content: tabs.scrollWidth }
}))
console.log(JSON.stringify(groups.filter(g => g.tabs.length > 1)))
await page.screenshot({ path: `${shots}/rewb-002-tabs-1280.png` })
const g = groups.find(x => x.more)
if (!g) { console.log('no group overflows'); await browser.close(); process.exit(0) }
const group = page.locator('.group').filter({ has: page.locator(`.tab[data-tile="${g.tabs[0]}"]`) })
await group.locator('.tabs-more button').click()
const items = await group.locator('.tabs-more-menu button').allTextContents()
console.log('menu:', items)
await page.screenshot({ path: `${shots}/rewb-002-tabs-menu.png` })
await group.locator('.tabs-more-menu button').last().click()
await page.waitForTimeout(800)
const after = await group.evaluate(el => {
  const strip = el.querySelector(':scope > .tabs'), act = strip.querySelector('.tab.active'), b = strip.getBoundingClientRect(), r = act.getBoundingClientRect()
  return { active: act.dataset.tile, inView: r.left >= b.left - 1 && r.right <= b.right + 1, more: strip.querySelector('.tabs-more button')?.textContent ?? null }
})
console.log('after pick:', JSON.stringify(after))
await page.screenshot({ path: `${shots}/rewb-002-tabs-picked.png` })
await browser.close()
