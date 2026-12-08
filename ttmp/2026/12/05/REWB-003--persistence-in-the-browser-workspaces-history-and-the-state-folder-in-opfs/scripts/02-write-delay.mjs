import { createRequire } from 'node:module'
const [pwDir, origin] = process.argv.slice(2)
const { chromium } = createRequire(import.meta.url)(pwDir)
const browser = await chromium.launch()
const page = await (await browser.newContext()).newPage()
await page.goto(origin + '#dsp')
await page.waitForFunction(() => document.querySelector('#title')?.textContent?.startsWith('Renaming'), null, { timeout: 30000 })
await page.waitForTimeout(2000)
const r = await page.evaluate(async () => {
  const read = async () => { const d = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('rewb')).getDirectoryHandle('workspaces'); return (await (await d.getFileHandle('dsp.js')).getFile()).text() }
  const out = []
  for (const v of [3, 4, 5, 6, 7]) {
    const t0 = performance.now()
    await window.__rewb.client.request('POST', 'ws/dsp/dispatch', { actions: [{ type: 'params/set', name: 'preset', value: v }], client: 'check' })
    const t1 = performance.now()
    while (!new RegExp(`preset: ${v}\\b`).test(await read())) await new Promise(r => setTimeout(r, 2))
    out.push({ request: Math.round(t1 - t0), write_after: Math.round(performance.now() - t1) })
    await new Promise(r => setTimeout(r, 1500))
  }
  return out
})
console.log(JSON.stringify(r))
await browser.close()
