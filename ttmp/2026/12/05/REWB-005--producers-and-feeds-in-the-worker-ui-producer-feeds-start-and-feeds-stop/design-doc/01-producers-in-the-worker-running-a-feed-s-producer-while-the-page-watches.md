---
Title: 'Producers in the worker: running a feed''s producer while the page watches'
Ticket: REWB-005
Status: active
Topics:
    - worker
    - port
    - frontend
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "How a feed's producer (ui.producer) runs in the bench worker: emit as a nested dispatch, the running statuses, stops, and a time limit; tested against a recording of the original's producer."
LastUpdated: 2026-12-05T23:48:17.881919661-05:00
WhatFor: "Implementing and reviewing REWB-005 (REWB-001 task 6ok9)."
WhenToUse: "Before changing how producers, feeds or the job queue run."
---

# Producers in the worker: running a feed's producer while the page watches

A *feed* is a list in a bench's state that grows while something runs: `ui.feed('events', { max: 500 })` declares
the slice `events` with the reducers `events/push` and `events/clear`. A *producer* is the function that fills it:
`ui.producer(events, emit => { … emit(item) … })`. The person starts it with the action `feeds/start` (a button made
by `ui.buttons([{ feed: events }])`), and every `emit` appends to the feed, which the page draws as it grows. In the
original the producer runs on the server's worker thread; in the port it does not run at all: `App.emit` throws
"Producers arrive with the job queue in a later phase" (`web/src/worker/app.ts`) and `runProducer` is empty.

Two presets have producers. `j-state` (*Widgets over the bench's own state*) reads an ESC/P-R print job and emits one
line per command; the browser has everything it needs for that. `e-stream` drives `gdb` (`debug(proto, …)`), which
the browser cannot run; it waits for the local runner (REWB-007).

## 1. What the original does

Recorded with `tools/golden/record_producer.py` (the original's App, a temporary workspace from `j-state`,
`feeds/start`, wait for the status to end) into `golden/producers/j-state.json`:

| What | Value |
|---|---|
| `running.events` | `starting` → `running` → `done` |
| items in `events` | 22, the first `{ seq: 0, level: 'notice', message: 'Exit1284', bytes: null }` |
| history | 25 lines: `do person feeds/start`, `event server running/set`, 22 × `event producer events/push`, `event server running/set` |

The code behind it (`server.py:467-481`):

```python
def emit(self, name, feed, items):
    if (name, feed) in self.stops: raise BinqError(f'The feed {feed} was stopped')
    self.dispatch(name, [{'type': f'{feed}/push', 'items': items}], by='producer', nested=True)

def run_producer(self, name, feed):
    self.dispatch(name, {'type': 'running/set', 'name': feed, 'status': 'running'}, by='server')
    with runner.lock: problem = runner.produce(source, state_now(name), feed)     # __ninq_produce(feed)
    stopped = (name, feed) in self.stops; self.stops.discard((name, feed))
    status = 'stopped' if stopped else 'done' if not problem else 'error: ' + first line of problem
    self.dispatch(name, {'type': 'running/set', 'name': feed, 'status': status}, by='server')
```

`feeds/start` is enqueued as a `produce` job (`server.py:362`); `feeds/stop` adds `(name, feed)` to `stops` before
the dispatch waits for the runner's lock (`:333`), so a stop reaches a running producer at its next `emit`, which
raises; the producer's JavaScript sees the exception and ends.

## 2. What the port can do the same way, and what it cannot

The port's App already has the pieces: the `produce` job kind, `stops`, `feeds/start` enqueueing the job,
`Runner.produce` (`__ninq_produce(feed)` after the script, as the original), and `BenchHost.do_ui_emit` calling
`app.emit`. `dispatchNow(…, nested = true)` is synchronous, so `emit` can dispatch from inside the QuickJS door, where
the answer must be a value and not a promise.

Each emit's state event is posted to the page as it happens (`app.event` → `postMessage`), so the page sees the feed
grow while the producer runs, even though the worker is busy.

What the port cannot do is *receive* anything while a producer runs. The worker is one thread running a synchronous
QuickJS call; a `feeds/stop` the page sends waits in the worker's message queue until the producer ends. Three
consequences follow, and the design accepts them:

- A stop sent before the producer starts (while its job waits) works as in the original: the job runs, and the
  first `emit` raises.
- A stop sent while it runs takes effect after it ends: the status is still `stopped` (the stop is recorded when the
  request is handled, and `runProducer` reads it after the run), but the items were all emitted.
- A producer that never ends would hold the worker for good. The port gives a producer a time limit,
  `PRODUCER_SECONDS = 20`: the host's QuickJS runtime gets an interrupt handler for the run, and the status says
  `error: the producer ran longer than 20 s`.

Reading a stop while running would need memory the page and worker share (`SharedArrayBuffer`, which needs the page
to be cross-origin isolated: `COOP: same-origin`, `COEP: require-corp` headers on every response). That is left for
later, with the deployment question it raises.

## 3. The port's statuses are dispatched nested

The original dispatches `running/set` at the top level (`by='server'`), which bumps the runner's generation (newer
work stops older tile jobs) and, if the script reads `running`, runs the script again before answering. In the port
the producer runs inside a job, which is synchronous, so the statuses are dispatched like the pushes:
`dispatchNow(…, 'server', …, nested = true)`. The history lines are the same (`event server running/set`); the state
events are the same. What differs: the generation is not bumped, and a script that reads `running` is marked to run
again when the page next asks (`rerun: 'script'` in the event, which makes the page reload) instead of being run
before the answer.

## 4. Tests

- `web/src/test/producers.test.ts`: a workspace from `j-state`, `feeds/start`, `drain()`; the feed's items, the
  statuses seen in the state events and the history kinds are compared with `golden/producers/j-state.json`.
- A stop before the job runs: the status is `stopped`, no item was pushed.
- A producer that loops forever: the status is `error: the producer ran longer than …` (with a short limit set for
  the test), and the bench still answers afterwards.
- Browser: `j-state`, the button "Read contrast-test.escpr"; the log tile fills; the status reads done.
