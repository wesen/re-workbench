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

## Step 3: The system prompt is frozen; the Now is appended (found while writing the report)

While writing the part-2 report I checked the claim that `max_tokens` had to grow because newer models think. The
claude-api skill's `shared/models.md` confirms that Claude Sonnet 5.5 has adaptive thinking on by default. Its next
line lists the breaking change "thinking blocks are tied to the model and the conversation", and the agent violated
it. Every model call rebuilt the top-level `system` with a fresh "# Now", so after an eval had changed the workspace,
the next call replayed the model's thinking under a different `system`. The fix keeps `system` fixed, appends each
turn's Now to `messages`, and tests that each request repeats the previous one byte for byte.

### Prompt Context
**User prompt (verbatim):** see REWB-002's diary, Step 1 ("alright, do 1-5. …").
**Assistant interpretation:** A defect in item 4's agent, found while writing the report that item 4 asked for.
**Inferred user intent:** An agent that works with a real key on the models it offers.
**Commit (code):** 7ab052d — "REWB-006: the agent's system prompt is frozen and each turn's Now is appended (thinking blocks are bound to the prompt)"

### What I did
- Read `claude-api/shared/models.md` (Sonnet 5.5: "Adaptive thinking on by default"; "thinking blocks are tied to
  the model and the conversation"), `shared/model-migration.md` § Migrating to Claude Sonnet 5.5, breaking change 3,
  and the Fable 5.1 section it points to ("Rebuilding the top-level `system` prompt or `tools` array between requests
  in the same conversation" invalidates every later thinking block; a 400 or, without it, outdated thinking), and
  `shared/prompt-caching.md` § Mid-conversation system messages (Sonnet 5.5, Opus 5.5, Haiku 5.5 take
  `{ role: 'system' }` in `messages`; not Sonnet 5; it must follow a user message and be last or followed by an
  assistant turn).
- Checked the SDK: `@anthropic-ai/sdk` 1.17.0 has `SystemMessageParam { role: 'system'; content }` in `MessageParam`.
- `web/src/worker/agent.ts`:
  - `SYSTEM` is the guide alone, cached;
  - `system()` became `now()`;
  - `turn()` appends the Now (a system message, or for models outside `SYSTEM_MESSAGES` a text block in the user's
    turn);
  - `finally` removes a turn that got no reply (from `turnStart`);
  - the mock skips system messages.
- `web/src/test/agent.test.ts`:
  - `system` is one block;
  - the first request's messages are `user, system`;
  - the second request repeats `system` and the first request's messages byte for byte;
  - a next turn repeats the whole second request and its Now shows `agent_note`;
  - a new test: a model without system messages (`claude-sonnet-5`) gets the Now as the user turn's first block.
- REWB-006 design doc §8.

### Why
- Appending keeps the prefix that thinking blocks are bound to, and keeps the prompt cache warm: the guide (the big
  part) is cached once per conversation and, with the Now out of `system`, the whole history is a cache prefix too.
- The Now is built in `turn()`: `send()` runs inside `POST agent`, on the worker's chain, and `context()` queues on
  the same chain (the deadlock of Step 2).

### What worked
- `pnpm vitest run src/test/agent.test.ts`: 10 passed (9 before + 1).
- `pnpm typecheck`: clean.
- Browser (`scripts/01-browser-check-agent.mjs` against my dev server on 5402): steps 0–5 as before; the two SDK
  requests now show `"messages":2,"system":["# You are the agent "]` and `"messages":4,"system":["# You are the
  agent "]`; page errors none.

### What didn't work
- First run of the changed tests: `Tests  3 failed | 7 passed (10)`.
  - `TypeError: Cannot read properties of undefined (reading 'body')` in the main test: my next-turn check set
    `app.agent.fetchImpl` but the agent keeps its SDK client, so the request went to the old fetch. The test now calls
    `configure({})` to make a new client.
  - `cuts a long result…` (`reading 'length'`) and `an eval that fails…` (`expected undefined to be true`) read the tool
    result at `messages[2]`; with the system message it is `messages[3]`.

### What I learned
- The canned replies could not show this defect, because they have no thinking blocks. A test of the request's shape
  (prefix equality) catches it without a model.
- Within a turn, the original showed the model the workspace after each eval (its rebuilt Now). Now the model sees a
  change through the eval's answer (`changed`) and the next turn's Now; it can always `eval` to look.

### What was tricky to build
- Leaving the conversation valid after a stopped turn. Stop before the first reply used to leave the question at the
  end of `messages`. With a system message after it, the next question would put a user message after a system
  message, which the API refuses. Such a turn is now removed from the end.

### What warrants a second pair of eyes
- `SYSTEM_MESSAGES` is a list of model-name prefixes from the skill's documentation. A model outside it gets the Now
  in the user turn, which works on every model.
- Progress notes: on Sonnet 5.5, notes longer than a sentence or two between tool calls come back as thinking blocks,
  which are empty under the default `display: "omitted"`, so the sidebar may stay quiet between evals. The
  documentation's remedy is `thinking.display` (`"updates"` is a beta). Not changed.

### What should be done in the future
- One real turn with a valid key: Sonnet 5.5, a question that makes it eval twice, and the requests logged.
- Decide about `thinking.display` for the sidebar.

### Code review instructions
- `web/src/worker/agent.ts` (`SYSTEM`, `turn()`, `finally`), `web/src/test/agent.test.ts` (the prefix checks).
- `cd web && pnpm vitest run src/test/agent.test.ts`.

### Technical details
- Request 1: `system: [guide]`, `messages: [user, system(Now)]`. Request 2: the same, plus `assistant(tool_use)`,
  `user(tool_result)`. Next turn: all of request 2, plus `assistant(text)`, `user`, `system(Now)`.
