// REWB-006 browser check: the agent's sidebar in 'files'.
//  1. first visit: the key form opens; choosing the mock and saving connects it ("mock · mock")
//  2. Ask (mock): "eval: workspace.addTile(…); return which.value" runs; the log shows user, text, eval, result, text;
//     the bench is fetched again and shows the new tile
//  3. Run JS: return 6 * 7 → 42
//  4. after a reload the saved setting is sent to the worker again (still "mock · mock")
//  5. the anthropic provider through the SDK in the worker, with baseURL on this origin (answered here, so no request
//     with workspace data leaves the machine): the request's headers, and the canned reply in the log
// Usage: node 01-browser-check-agent.mjs <playwright-core dir> <page origin> <screenshot dir>
import { createRequire } from 'node:module'
const [pwDir, origin, shots] = process.argv.slice(2)
const { chromium } = createRequire(import.meta.url)(pwDir)
const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await context.newPage()
const errors = []
page.on('pageerror', e => errors.push(String(e)))
const seen = []
await context.route(`${origin}/fake-api/**`, async route => {
  const r = route.request()
  const body = JSON.parse(r.postData() || '{}')
  seen.push({ url: r.url(), headers: r.headers(), messages: body.messages?.length, system: body.system?.map(b => b.text.slice(0, 20)), tools: body.tools?.map(t => t.name) })
  const n = seen.length
  const content = n === 1 ? [{ type: 'text', text: 'Looking.' }, { type: 'tool_use', id: 'toolu_b1', name: 'eval', input: { code: 'return which.value' } }]
    : [{ type: 'text', text: 'It is **logo.png**.' }]
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: `msg_${n}`, type: 'message', role: 'assistant', model: 'claude-sonnet-5-5',
    content, stop_reason: n === 1 ? 'tool_use' : 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }) })
})

const kinds = () => page.evaluate(() => [...document.querySelectorAll('#agent-log .msg')].map(m => m.className.replace('msg ', '')))
async function waitKinds(n) { await page.waitForFunction(n => document.querySelectorAll('#agent-log .msg').length >= n, n, { timeout: 30000 }) }

await page.goto(origin + '#files')
await page.waitForFunction(() => document.querySelector('#title')?.textContent && document.querySelector('#title').textContent !== '…', null, { timeout: 30000 })
console.log('0. drawer open on first visit:', await page.locator('#agent').isVisible())
if (await page.locator('#agent').isHidden()) await page.click('#toggle-agent')
await page.waitForSelector('#agent-key-form', { timeout: 10000 })
console.log('1. key form on first visit: yes; header:', await page.textContent('#agent-model'))
await page.selectOption('#agent-model-pick', 'mock')
await page.click('#agent-key-save')
await page.waitForFunction(() => document.querySelector('#agent-model')?.textContent === 'mock · mock', null, { timeout: 10000 })
console.log('   after Save:', await page.textContent('#agent-model'), '| form closed:', await page.locator('#agent-key-form').count() === 0)

const before = await kinds()
await page.fill('#agent-input', "eval: workspace.addTile('agent_note', '1 + 1'); return which.value")
await page.press('#agent-input', 'Enter')
await waitKinds(before.length + 5)
await page.waitForFunction(() => !!document.querySelector('.tab .name') && [...document.querySelectorAll('.tab .name')].some(t => t.textContent.includes('agent_note')), null, { timeout: 15000 }).catch(() => {})
const after = await kinds()
console.log('2. mock Ask:', after.slice(before.length).join(', '))
console.log('   result:', await page.evaluate(() => [...document.querySelectorAll('#agent-log .msg.result pre')].at(-1)?.textContent))
console.log('   tile tab agent_note:', await page.evaluate(() => [...document.querySelectorAll('.tab .name')].some(t => t.textContent.includes('agent_note'))))

await page.check('input[name=mode][value=js]')
await page.fill('#agent-input', 'return 6 * 7')
await page.press('#agent-input', 'Enter')
await waitKinds(after.length + 2)
console.log('3. Run JS:', await page.evaluate(() => [...document.querySelectorAll('#agent-log .msg.result pre')].at(-1)?.textContent))
await page.screenshot({ path: `${shots}/rewb-006-agent-mock.png` })

await page.reload()
await page.waitForFunction(() => document.querySelector('#agent-model')?.textContent === 'mock · mock', null, { timeout: 30000 }).catch(() => {})
console.log('4. after reload:', await page.textContent('#agent-model'), '| log entries kept by the worker? (a reload starts a new worker):', (await kinds()).length)

await page.evaluate(o => window.__rewb.client.request('POST', 'agent/config', { key: 'sk-ant-fake', provider: 'anthropic', model: 'claude-sonnet-5-5', baseURL: o + '/fake-api' }), origin)
await page.waitForFunction(() => document.querySelector('#agent-model')?.textContent?.startsWith('anthropic'), null, { timeout: 10000 }).catch(() => {})
await page.check('input[name=mode][value=ask]')
const n0 = (await kinds()).length
await page.fill('#agent-input', 'Which file is open?')
await page.press('#agent-input', 'Enter')
await waitKinds(n0 + 5).catch(() => {})
console.log('5. anthropic via the SDK:', (await kinds()).slice(n0).join(', '), '| header:', await page.textContent('#agent-model'))
console.log('   requests seen:', seen.length)
for (const s of seen) console.log('   ', JSON.stringify({ url: s.url.replace(origin, ''), auth: s.headers.authorization, browser: s.headers['anthropic-dangerous-direct-browser-access'],
  version: s.headers['anthropic-version'], messages: s.messages, system: s.system, tools: s.tools }))
console.log('   last text:', await page.evaluate(() => [...document.querySelectorAll('#agent-log .msg.text')].at(-1)?.innerHTML))
await page.screenshot({ path: `${shots}/rewb-006-agent-sdk.png` })
console.log('page errors:', errors.length ? errors : 'none')
await browser.close()
