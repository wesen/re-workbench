// REWB-003 browser check: what outlives a reload, in OPFS, through the page.
//  1. the judge's scenario: New → 'judge-logo' → Blank → edit → Save → reload: the workspace is there, edited
//  2. a parameter set in dsp survives a reload; its history too; how long until the write is in OPFS
//  3. a second tab: starts from what is kept, says its changes are not kept
//  4. Download gives the script; Open file makes a workspace; Start over brings back the 40 presets
// Usage: node 01-browser-check-reload.mjs <playwright-core dir> <page origin, e.g. http://127.0.0.1:5402/> <screenshot dir>
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
const [pwDir, origin, shots] = process.argv.slice(2)
const { chromium } = createRequire(import.meta.url)(pwDir)
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', e => errors.push(String(e)))
const say = (...a) => console.log(...a)
const loaded = async (p, title) => p.waitForFunction(t => document.querySelector('#title')?.textContent?.startsWith(t), title, { timeout: 30000 })
const options = p => p.evaluate(() => [...document.querySelectorAll('#ws option')].map(o => o.value))
const opfs = (p, path) => p.evaluate(async path => {
  try {
    let d = await (await navigator.storage.getDirectory()).getDirectoryHandle('rewb')
    const parts = path.split('/')
    for (const x of parts.slice(0, -1)) d = await d.getDirectoryHandle(x)
    return await (await (await d.getFileHandle(parts.at(-1))).getFile()).text()
  } catch (e) { return null }
}, path)

await page.goto(origin + '#dsp')
await loaded(page, 'Renaming')
say('first start: options', (await options(page)).length, '| storage', JSON.stringify(await page.evaluate(() => window.__rewb.client.request('GET', 'info').then(i => i.storage))))
say('first start: dsp.js in OPFS', (await opfs(page, 'workspaces/dsp.js'))?.length ?? null, 'chars')

// 1. the judge's scenario
await page.click('#new')
await page.fill('#newname', 'judge-logo')
await page.click('#blank')
await loaded(page, 'judge-logo')
await page.click('#toggle-script')
const edited = (await page.inputValue('#script-text')).replace("ui.note('Ask the agent, or edit this script.')", "ui.note('kept across a reload')")
await page.fill('#script-text', edited)
await page.click('#script-save')
await page.waitForFunction(() => document.body.textContent.includes('kept across a reload'), null, { timeout: 20000 })
await page.reload()
await page.waitForFunction(() => document.querySelectorAll('#ws option').length > 0, null, { timeout: 30000 })
await page.waitForTimeout(1500)
const opts = await options(page)
say('1. after reload: options', opts.length, '| judge-logo listed', opts.includes('judge-logo'), '| hash', await page.evaluate(() => location.hash),
  '| note shown', await page.evaluate(() => document.body.textContent.includes('kept across a reload')))

// 2. a parameter in dsp, its history, and the write delay
await page.goto(origin + '#dsp'); await loaded(page, 'Renaming')
const t0 = Date.now()
await page.evaluate(() => window.__rewb.client.request('POST', 'ws/dsp/dispatch', { actions: [{ type: 'params/set', name: 'preset', value: 11 }], client: 'check' }))
let waited = null
for (let i = 0; i < 200; i++) { if (/preset: 11\b/.test(await opfs(page, 'workspaces/dsp.js') ?? '')) { waited = Date.now() - t0; break } await page.waitForTimeout(10) }
say('2. dispatch → dsp.js in OPFS has preset 11 after', waited, 'ms (polled every 10 ms, so at most this)')
await page.reload(); await loaded(page, 'Renaming'); await page.waitForTimeout(800)
const hist = await page.evaluate(() => window.__rewb.client.request('GET', 'ws/dsp/history'))
say('2. after reload: slider', await page.locator('.group input[type=range]').first().inputValue(), '| history', hist.history.length, 'lines, undo', hist.undo,
  '| last', JSON.stringify(hist.history[0]?.actions))

// 3. a second tab
const second = await ctx.newPage()
await second.goto(origin + '#dsp'); await loaded(second, 'Renaming'); await second.waitForTimeout(500)
say('3. second tab: storage', JSON.stringify(await second.evaluate(() => window.__rewb.client.request('GET', 'info').then(i => i.storage))),
  '| banner', await second.locator('#notkept').count() ? (await second.locator('#notkept').textContent()).slice(0, 90) : null,
  '| slider', await second.locator('.group input[type=range]').first().inputValue())
await second.screenshot({ path: `${shots}/rewb-003-second-tab.png` })
await second.close()

// 4. Download, Open file, Start over
await page.goto(origin + '#judge-logo'); await loaded(page, 'judge-logo')
if (!(await page.locator('#script').isVisible())) await page.click('#toggle-script')
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#script-download')])
const got = readFileSync(await dl.path(), 'utf8')
say('4. download:', dl.suggestedFilename(), got.length, 'chars, has the note', got.includes('kept across a reload'))
await page.click('#new')
await page.setInputFiles('#open-file-input', { name: 'from-disk.js', mimeType: 'text/javascript', buffer: Buffer.from(got.replace('kept across a reload', 'opened from a file')) })
await page.waitForFunction(() => document.body.textContent.includes('opened from a file'), null, { timeout: 20000 })
say('4. open file: hash', await page.evaluate(() => location.hash), '| listed', (await options(page)).includes('from-disk'))
await page.click('#new')
await page.screenshot({ path: `${shots}/rewb-003-new-dialog.png` })
await page.click('#start-over')
await page.click('#start-over-yes')
await page.waitForFunction(() => document.querySelectorAll('#ws option').length > 0 && !document.querySelector('#modal'), null, { timeout: 30000 })
await page.waitForTimeout(1500)
const after = await options(page)
say('4. start over: options', after.length, '| judge-logo', after.includes('judge-logo'), '| from-disk', after.includes('from-disk'), '| dsp preset back to', /preset: (\d+)/.exec(await opfs(page, 'workspaces/dsp.js') ?? '')?.[1] ?? '(no state written)')
say('page errors:', errors.length ? errors : 'none')
await browser.close()
