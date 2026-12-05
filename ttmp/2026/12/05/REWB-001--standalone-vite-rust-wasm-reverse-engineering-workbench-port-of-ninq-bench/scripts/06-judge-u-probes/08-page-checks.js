// judge-u: the page checks, as run through the Playwright MCP's browser_run_code_unsafe against
// `npx vite --port 5321 --strictPort` in web/. Each scenario opens its own browser context (the MCP browser is
// shared), so another agent's navigation cannot change what it sees. Paste one function per call.

// 1. dsp: talk label with meters off/on (the count is the SVG's aria-label, not visible text)
async (page) => { const ctx = await page.context().browser().newContext({ viewport: { width: 1280, height: 720 } }); const p = await ctx.newPage(); try { await p.goto('http://localhost:5321/#dsp'); await p.waitForTimeout(3000); const st = () => p.evaluate(() => { const g = [...document.querySelectorAll('.group')].find(g => g.querySelector('.tab.active[data-tile=talk]')); const m = g && g.innerHTML.match(/\d+ messages? between \d+/); return { checked: document.querySelector('input[type=checkbox][data-n=meters]').checked, label: m && m[0] }; }); const a = await st(); await p.locator('input[type=checkbox][data-n=meters]').click(); await p.waitForTimeout(2000); return { a, b: await st() }; } finally { await ctx.close(); } }
// → {"a":{"checked":false,"label":"58 messages between 2"},"b":{"checked":true,"label":"168 messages between 2"}}

// 2. state: move, undo, redo, History, and the Script drawer's text before and after Run
async (page) => { const ctx = await page.context().browser().newContext({ viewport: { width: 1280, height: 720 } }); const p = await ctx.newPage(); const log = []; try { await p.goto('http://localhost:5321/#state'); await p.waitForTimeout(3500); const board = () => p.evaluate(() => [...document.querySelectorAll('h4')].map(h => h.textContent).join(' / ')); const script = () => p.evaluate(() => { const t = document.querySelector('#script-text'); return { len: t.value.length, hasTasks: /tasks:\s*\[/.test(t.value) }; }); log.push({ step: 'start', board: await board(), script: await script() }); await p.getByRole('button', { name: 'Name the remaining remote commands' }).dragTo(p.getByRole('heading', { name: 'doing 2' })); await p.waitForTimeout(1500); log.push({ step: 'moved', board: await board(), script: await script() }); await p.getByRole('button', { name: 'History', exact: true }).click(); await p.waitForTimeout(500); await p.getByRole('button', { name: 'Undo' }).click(); await p.waitForTimeout(1500); log.push({ step: 'undone', board: await board(), histOpen: await p.evaluate(() => !!document.querySelector('.hist') && document.querySelector('.hist').offsetParent !== null) }); await p.getByRole('button', { name: 'Redo' }).click(); await p.waitForTimeout(1500); log.push({ step: 'redone', board: await board(), script: await script() }); await p.getByRole('button', { name: 'Run', exact: true }).click(); await p.waitForTimeout(2500); log.push({ step: 'after Run', script: await script() }); return log; } finally { await ctx.close(); } }
// → start todo 2/doing 2/done 2, len 6180 no tasks; moved todo 1/doing 3/done 2, len 6180 no tasks; undone 2/2/2,
//   histOpen false; redone 1/3/2; after Run len 6861, hasTasks true

// 3. state: the producer button
//   click 'button', { name: /Start Read contrast-test/ } → run tile 'starting · 0 items', log '0 lines', after 9 s too;
//   status '8 tiles · 107 ms · drawn here: running'; no banner

// 4. New → 'judge-logo' → Blank → Script → a script with src.file('ui/fixtures/formats/logo.png') → Ctrl+S
//   → banner 'Reading ui/fixtures/formats/logo.png is not allowed. Use --allow-read ui/fixtures/formats/logo.png
//      at judge-logo.js:6'; with ui.fixture('formats/logo.png') → '1 tiles · saved and ran', option text
//      'judge-logo: a long first comment line about the logo'; page.reload() → URL #agent, 40 options, no judge-logo
