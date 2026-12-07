// REWB-002 browser check, kvr0: in 'unknown', the tree 'The grammar so far': does a row overlap the hex column?
// Prints each row's name and bytes boxes; a screenshot of the tile.
// Usage: node 05-browser-check-tree-row.mjs <playwright-core dir> <page url (…#unknown)> <screenshot dir>
import { createRequire } from 'node:module'
const [pwDir, url, shots] = process.argv.slice(2)
const { chromium } = createRequire(import.meta.url)(pwDir)
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
await page.goto(url)
await page.waitForFunction(() => document.querySelectorAll('.tile .tree, .tile .trow, .tile [class*=tree]').length > 0, null, { timeout: 30000 })
await page.waitForTimeout(1500)
const info = await page.evaluate(() => {
  const tab = [...document.querySelectorAll('.tab')].find(t => t.textContent.includes('grammar so far'))
  if (!tab) return { error: 'no tab', tabs: [...document.querySelectorAll('.tab')].map(t => t.textContent) }
  const g = tab.closest('.group'); const id = tab.dataset.tile
  if (!tab.classList.contains('active')) return { error: 'not active', id }
  const el = g.querySelector(`.tile[data-tile="${id}"]`)
  const rows = [...el.querySelectorAll('*')].filter(x => x.children.length && getComputedStyle(x).display.includes('grid') || x.matches('.row, .trow, li, tr')).slice(0, 40)
  return { id, html: el.innerHTML.slice(0, 1500), rows: rows.slice(0, 12).map(r => ({ cls: r.className, text: r.textContent.slice(0, 60), box: r.getBoundingClientRect().toJSON() })) }
})
console.log(JSON.stringify(info, null, 1).slice(0, 4000))
const tile = page.locator('.tab', { hasText: 'grammar so far' }).locator('xpath=ancestor::div[contains(@class,"group")]')
await tile.screenshot({ path: `${shots}/rewb-002-tree-row.png` })
await browser.close()
