---
Title: 'Diary: agent in the browser'
Ticket: REWB-006
Status: active
Topics:
    - agent
    - frontend
    - worker
DocType: diary
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "The main agent's diary of REWB-006: the original's agent ported into the worker, calling the Messages API with the official SDK and a key given in the page."
LastUpdated: 2026-12-06T00:04:47.246756903-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: agent in the browser

This diary belongs to the main agent while it works on REWB-006. The request that started REWB-002 to REWB-007 is
quoted in REWB-002's diary, Step 1; the follow-up asking for tickets, design docs and diaries is quoted there too.

## Step 1: Reading the original's agent, and the design

The original's agent is one file, `ninqlib/agent.py` (191 lines): one tool (`eval`), a loop of at most 16 model
calls, results cut at 12000 characters, a system prompt built from `ui/agent.md` and the workspace as it is now,
and a mock provider. The port had the sidebar's frame with the line "The agent arrives in phase 5". I wrote the
design doc before any code: the agent stays next to the App in the worker; the model call uses the official
TypeScript SDK, as the claude-api skill asks for TypeScript code; the key comes from the page.

### Prompt Context
**User prompt (verbatim):** see REWB-002's diary, Step 1 ("alright, do 1-5. …") and its follow-up ("Create appropriate docmgr tickets and ddesign docs, …").
**Assistant interpretation:** Item 4, third part: the agent in the browser.
**Inferred user intent:** The bench's agent works in the frontend-only app as in the original, without a server.
**Commit (code):** 64bf872 (with Step 2).

### What I did
- Read `agent.py` whole; `server.py:862-872` (routes `agent`, `agent/stop`, `agent/reset`) and `:707-717`
  (`App.context`); `ui/app.js:1248-1296` (the sidebar's form, entries and `pollAgent`), `ui/index.html:39-51`.
- Read the claude-api skill's TypeScript files: `typescript/claude-api/README.md` (client, errors, stop reasons,
  caching, thinking) and `tool-use.md` (the manual loop, tool results).
- `pnpm add @anthropic-ai/sdk` → 1.17.0. Read its `client.d.ts`: `dangerouslyAllowBrowser`, `fetch`, `baseURL`,
  `maxRetries`; error classes in `core/error.d.ts`.
- Design doc `design-doc/01-the-agent-in-the-browser-…md` §1–§6, four tasks.

### Why
- The manual loop (not the SDK's tool runner): the loop must log each step for the sidebar, honour Stop between
  calls, and cut results, as the original's; the skill names custom logging as the reason to keep a manual loop.
- `max_tokens: 16000` instead of 4096: thinking counts against it on newer models.
- The guide as a cached system block: it is the same in every call; the "Now" block changes after each eval.

### What worked
- `preview()` (server.py) was already ported (`app.ts:874`), and the original's `.alog`/`.msg`/`.aform` styles come
  with `app.css`, which the port loads; `W.md` (escaping markdown) comes with the legacy widgets.

### What didn't work
- N/A (reading and design).

### What I learned
- The SDK refuses to run where it detects a browser unless `dangerouslyAllowBrowser: true`; with it, it adds the
  header `anthropic-dangerous-direct-browser-access: true` (`client.js:146-147`, `:1021-1022`).

### What was tricky to build
- N/A.

### What warrants a second pair of eyes
- §4 (the key in the page): any script on the origin can read sessionStorage/localStorage.

### What should be done in the future
- Proposals (mode `propose`).

### Code review instructions
- The design doc.

### Technical details
- N/A.

## Step 2: The agent, the sidebar, tests and the browser

The agent runs in the worker and the sidebar talks to it. With the mock, "eval: workspace.addTile(…)" adds a tile
and the bench shows it; Run JS answers 42 for `return 6 * 7`; with the anthropic provider the SDK in the worker sends
the request (checked against a `baseURL` on the dev server that Playwright answers). 255 tests pass.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Implement the design.
**Inferred user intent:** As Step 1.
**Commit (code):** 64bf872 — "REWB-006: the agent in the browser (agent.py's loop in the worker, the Messages API through @anthropic-ai/sdk, the sidebar)"; 6e86a0f — "REWB-005: check REWB-001 task 6ok9 (left out of aedd2b2)"

### What I did
- `worker/agent.ts`: `Agent` with `configure` (key, model, provider, baseURL), `describe`, `entries`, `reset`,
  `stop`, `send` (modes ask, js; propose refused), `turn` (the loop, `refusal` and `max_tokens` stop reasons),
  `runEval`, `system` (two blocks), `call` (SDK client, created lazily), `mock`; errors told apart by the SDK's
  classes.
- `worker/app.ts`: `agent` field with a host (`context`, `workspaceNames`, `evalIn`, `evalNow`, `event`);
  `context(name)` (server.py's, plus `replayed`, the ops the bench is replayed for); `agentEval(name, code)`;
  `info().agent = agent.describe()`; option `serial`.
- `worker/bench.worker.ts`: the request chain became `serial(fn)`, given to the App.
- `worker/router.ts`: `GET agent?since=`, `POST agent`, `agent/stop`, `agent/reset`, `agent/config`.
- Page: `benchApi.ts` (`agent` query that appends entries after each `agent` event, by seq; four mutations),
  `agentKey.ts` (sessionStorage / localStorage, `restoreAgent()` at start), `ui/AgentPanel.tsx`, `App.tsx`,
  `extra.css` (`.akey`), `pageSlice.ts` (drawer open by default, as the original's).
- `test/agent.test.ts` (9), `live-helpers.ts` (`serial`); `scripts/01-browser-check-agent.mjs`.

### Why
- `evalIn`/`evalNow`: see "What was tricky to build".
- The page's log is an RTK Query cache entry with `onCacheEntryAdded`, as the page's other worker state is.

### What worked
- `pnpm vitest run src/test/agent.test.ts`: 9 passed. `pnpm typecheck && pnpm test`: 14 files, 255 tests passed.
- Browser (`node scripts/01-browser-check-agent.mjs <playwright-core> http://127.0.0.1:5402 .playwright-mcp`):
  ```
  0. drawer open on first visit: true
  1. key form on first visit: yes; header: not connected
  2. mock Ask: user, text, eval, result, text
  3. Run JS: 42
  4. after reload: mock · mock | log entries kept by the worker? (a reload starts a new worker): 0
  5. anthropic via the SDK: user, text, eval, result, text | header: anthropic · claude-sonnet-5-5
     requests seen: 2
  page errors: none
  ```
  The two requests: `auth: "Bearer sk-ant-fake"`, `browser: "true"`, `version: "2026-10-21"`, messages 1 then 3,
  system `["# You are the agent ", "# Now\n\nWorkspace: fi"]`, tools `["eval"]`. Playwright's `context.route`
  answered the worker's fetch.
- CORS: `curl -X OPTIONS https://api.anthropic.com/v1/messages` with `Origin: http://127.0.0.1:5402` and the SDK's
  header list → `HTTP/2 200`, `access-control-allow-origin: *`, `access-control-allow-headers:` all of them. (No
  body, no key: nothing of the user's left the machine.)

### What didn't work
- First test run: `AssertionError: expected null to be 'sk-ant-test'` for `headers.get('x-api-key')`. A script in
  the scratchpad printed the header names the SDK sends: `authorization` and no `x-api-key`; the value's length (18)
  was that of `Bearer sk-ant-test`, so nothing came from the environment (no `ANTHROPIC_*` variables are set). The
  SDK's `apiKeyAuth` sends `Authorization: Bearer ${apiKey}` (`client.js:453-457`); the skill's
  `api-version-migration.md` lists it ("API keys are sent as `Authorization: Bearer` (every SDK and the CLI)").
- Then `expected '2026-10-21' to be '2023-06-01'` for `anthropic-version`: the SDK sends the newer API version. Its
  changes (sampling parameters, documents in assistant turns, citations on user text) touch nothing the agent sends.
- `Error: No API GET /agent?since=3`: the router takes the query in `r.query`, not in the path; the test's helper
  splits it now. Then `since=3` returned the whole log: seq goes on across New chat, as in the original.
- `pnpm typecheck`: `TS2345: Argument of type '{ text: any; }' is not assignable to parameter of type 'string'` in
  `AgentPanel.tsx` (three places): `page.actions.toast` takes the text.

### What I learned
- The deadlock below would not have shown in the tests without a chain: `testApp()` had no `serial`, so the test
  helper now builds one like the worker's, and the console test goes through it.

### What was tricky to build
- One chain for requests and the agent's evals. The worker answers requests one at a time on a promise chain; the
  agent's turn runs outside it (it awaits the network), and each eval must not run in the middle of a request, so it
  is queued on the chain. But `POST agent` with mode `js` is itself a request on the chain: queuing its eval would
  wait for the request that waits for the eval. Found while reading `send` before running anything; the host got
  `evalNow` for that case.

### What warrants a second pair of eyes
- The key in the page (design doc §4).
- No call with a valid key was made: the machine has none. The request shape, the headers and CORS are checked; the
  model's reply shape is the SDK's type.
- `agent/config` accepts `baseURL` from the page; it only changes where this tab's own worker sends its own key.

### What should be done in the future
- Propose mode (proposals). Streaming the model's reply into the sidebar. Keeping the conversation across a reload.
- The local runner (REWB-007) could hold the key outside the page.

### Code review instructions
- `web/src/worker/agent.ts`, `app.ts` (`agent`, `context`, `agentEval`, `serial`), `bench.worker.ts` (`serial`),
  `web/src/ui/AgentPanel.tsx`, `web/src/app/agentKey.ts`.
- `cd web && pnpm vitest run src/test/agent.test.ts`.

### Technical details
- Screenshots: `.playwright-mcp/rewb-006-agent-mock.png`, `.playwright-mcp/rewb-006-agent-sdk.png`.
