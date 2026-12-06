// REWB-007 browser check: the page served by rewb-runner, paired through the URL it printed (#runner=<token>), runs
// debug() on demo:proto from the browser's worker (synchronous XHR → runner → gdb) and gets the recorded stops.
// Usage: node 01-browser-check-runner.mjs <playwright-core dir> <printed URL with #runner=…> <repo> <screenshot dir>
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
const [pwDir, printed, repo, shots] = process.argv.slice(2)
const { chromium } = createRequire(import.meta.url)(pwDir)
const want = JSON.parse(readFileSync(`${repo}/golden/ws/debugger.json`, 'utf8')).full.tiles.stops.value
const DEBUG = `
const proto = bin('demo:proto')
return debug(proto, { stdin: ui.fixture('proto-frames.bin') }, d => {
  d.breakAt(0x138c)
  const out = []
  for (let i = 0; i < 10; i++) {
    const s = d.continue()
    if (s.reason !== 'breakpoint') { out.push({ stop: s.reason, code: s.code ?? null }); break }
    const cmd = s.arg(0), n = s.arg(2)
    out.push({ stop: 'dispatch', at: s.pc, cmd: '0x' + cmd.toString(16), n, payload: n ? s.read(s.arg(1), n) : '' })
  }
  return out
})`
const browser = await chromium.launch()
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
const errors = []
page.on('pageerror', e => errors.push(String(e)))
await page.goto(printed)
await page.waitForFunction(() => document.querySelector('#title')?.textContent && document.querySelector('#title').textContent !== '…', null, { timeout: 30000 })
console.log('1. hash after load:', JSON.stringify(await page.evaluate(() => location.hash)), '| token kept in sessionStorage:', await page.evaluate(() => !!sessionStorage.getItem('rewb.runner')))
await page.waitForFunction(() => window.__rewb.client.request('GET', 'runner').then(r => r.paired), null, { timeout: 10000, polling: 200 })
const info = await page.evaluate(() => window.__rewb.client.request('GET', 'runner'))
console.log('2. paired:', info.paired, '| abilities:', info.abilities, '| platform:', info.platform)
const t0 = Date.now()
const out = await page.evaluate(code => window.__rewb.client.request('POST', 'ws/files/eval', { code }), DEBUG)
console.log('3. debug() from the browser worker:', out.error ? 'error: ' + out.error : `${out.value.length} stops in ${Date.now() - t0} ms`)
console.log('   equal to the recording:', JSON.stringify(out.value) === JSON.stringify(want))
if (JSON.stringify(out.value) !== JSON.stringify(want)) console.log('   got', JSON.stringify(out.value), '\n   want', JSON.stringify(want))
await page.click('#runner-btn')
console.log('4. Runner menu:', (await page.textContent('#runner-status')).trim())
await page.screenshot({ path: `${shots}/rewb-007-runner.png` })
await page.reload()
await page.waitForFunction(() => window.__rewb.client.request('GET', 'runner').then(r => r.paired), null, { timeout: 10000, polling: 200 }).catch(() => {})
console.log('5. after reload, paired again:', (await page.evaluate(() => window.__rewb.client.request('GET', 'runner'))).paired)
console.log('page errors:', errors.length ? errors : 'none')
await browser.close()
