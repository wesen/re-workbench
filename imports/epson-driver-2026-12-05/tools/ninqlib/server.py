"""`ninq ui`: the workbench in a browser.

A small HTTP server (standard library only) in front of the workspaces: it runs their scripts, applies actions to
their state and writes it back into them, keeps a log of actions (undo, redo, and what the agent did), applies tray
changes, runs eval() for the console and the agent, and lets the page poll for events.

An action re-runs the script only when it changes a path of the state the last run read (store.touches); otherwise
the page redraws the tiles that bind to what changed, and nothing is worked out again.
"""
from __future__ import annotations

import json
import mimetypes
import os
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

from binqlib.errors import BinqError

from . import bench as B

STATIC = Path(__file__).with_name('ui')
STORE = Path(__file__).with_name('js') / 'store.js'
MAX_BODY = 4 << 20


class History:
    """One workspace's actions, as a log on disk: {kind: do|undo|redo|script, by, actions, before, after}."""

    def __init__(self, path):
        self.path = Path(path)
        self.lines, self.undo, self.redo = [], [], []
        if self.path.exists():
            for text in self.path.read_text().splitlines():
                try: self._add(json.loads(text), write=False)
                except (ValueError, IndexError): continue

    def _add(self, line, write=True):
        line = {**line, 'n': len(self.lines)}
        self.lines.append(line)
        if line['kind'] == 'do':
            self.undo.append(line['n'])
            self.redo.clear()
        elif line['kind'] == 'undo' and self.undo:
            self.redo.append(self.undo.pop())
        elif line['kind'] == 'redo' and self.redo:
            self.undo.append(self.redo.pop())
        if write:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            with self.path.open('a') as f: f.write(json.dumps(line, default=str) + '\n')
        return line

    def record(self, kind, by, **data):
        return self._add({'kind': kind, 'by': by, 'time': time.time(), **data})

    def counts(self):
        return {'undo': len(self.undo), 'redo': len(self.redo)}

    def list(self, limit=50):
        out = []
        for line in reversed(self.lines[-limit:]):
            item = {k: line.get(k) for k in ('n', 'kind', 'by', 'time', 'actions', 'op', 'of', 'changed', 'why')}
            item['undone'] = line['kind'] == 'do' and line['n'] in self.redo
            out.append({k: v for k, v in item.items() if v is not None})
        return out


def related(a, b):
    """One path is the other, or inside it (store.js touches, for one pair)."""
    return a == b or a == '' or b == '' or a.startswith(b + '.') or b.startswith(a + '.')


MISSING = object()
BRANCH = '.proposal'


def is_branch(name):
    return bool(name) and name.endswith(BRANCH)


def digest(text):
    import hashlib
    return hashlib.sha1(text.encode()).hexdigest()[:16]


def get_path(obj, path):
    for k in path.split('.') if path else []:
        if not isinstance(obj, dict) or k not in obj: return MISSING
        obj = obj[k]
    return obj


def patch(state, source, paths):
    """state, with the value of each path taken from source (or removed where source has none): undo of one step,
    which leaves alone what other steps (streams, other people) changed since."""
    out = json.loads(json.dumps(state))
    for path in paths:
        keys = path.split('.')
        value = get_path(source, path)
        node = out
        for k in keys[:-1]:
            if not isinstance(node.get(k), dict):
                if value is MISSING: node = None; break
                node[k] = {}
            node = node[k]
        if node is None: continue
        if value is MISSING: node.pop(keys[-1], None)
        else: node[keys[-1]] = json.loads(json.dumps(value))
    return out


BACKGROUND = ('producer', 'server', 'watcher')     # actions from these are logged, but not undone


class App:
    def __init__(self, config):
        self.config = config
        self.workspaces = B.Workspaces(Path(config['state']) / 'workspaces')
        self.runners = {}
        self.runinfo = {}                           # name → what the last run read, bound, declared (by script body)
        self.memory = {}                            # name → slices kept in memory only (persist: false)
        self.histories = {}
        self.revs = {}                              # name → revision of its state: pages apply snapshots in order
        self.stops = set()                          # (workspace, feed) producers asked to stop
        self.mtimes = {}                            # files tiles read → mtime (the watcher)
        self.proposals = {}                         # workspace → the agent's proposal (a branch) waiting for review
        self.budget = config.get('budget')          # seconds a request works on tiles before the worker takes over
        self.project_path = self.workspaces.root / '.project.json'
        try: self.project = json.loads(self.project_path.read_text())
        except (OSError, ValueError): self.project = {}
        self.lock = threading.Lock()
        self.events, self.seq = [], 0
        self.ev_lock = threading.Condition()
        self.jobs, self.job_cv = [], threading.Condition()
        threading.Thread(target=self.work_loop, name='ninq-worker', daemon=True).start()
        if config.get('watch', True): threading.Thread(target=self.watch_loop, name='ninq-watcher', daemon=True).start()
        from .agent import Agent
        self.agent = Agent(self, config.get('agent', 'anthropic'), config.get('model'))

    # --- events (the page polls them) ------------------------------------------------------------------------
    def event(self, kind, **data):
        with self.ev_lock:
            self.seq += 1
            self.events.append({'seq': self.seq, 'type': kind, 'time': time.time(), **data})
            self.events = self.events[-500:]
            self.ev_lock.notify_all()
        return self.seq

    def since(self, seq, wait=0.0):
        with self.ev_lock:
            if wait and not any(e['seq'] > seq for e in self.events):
                self.ev_lock.wait(timeout=wait)
            return {'seq': self.seq, 'events': [e for e in self.events if e['seq'] > seq]}

    # --- the worker: pending tiles, refreshes, prefetch, producers (newest work for a bench wins) --------------------
    def enqueue(self, job):
        with self.job_cv:
            if job['kind'] != 'produce':
                self.jobs = [j for j in self.jobs if not (j['name'] == job['name'] and j['kind'] == job['kind'])]
            self.jobs.append(job)
            self.job_cv.notify()

    def work_loop(self):
        while True:
            with self.job_cv:
                while not self.jobs: self.job_cv.wait()
                job = next((j for j in self.jobs if j['kind'] != 'prefetch'), self.jobs[0])     # prefetch last
                self.jobs.remove(job)
            try:
                self.do_job(job)
            except Exception:
                traceback.print_exc()

    def do_job(self, job):
        name, kind = job['name'], job['kind']
        r = self.runner(name)
        send = lambda tiles: self.event('tiles', name=name, gen=job.get('gen'), tiles=tiles)
        if kind == 'tiles':
            r.finish(job['ids'], job['gen'], send)
        elif kind == 'refresh':
            with r.lock:
                if r.gen != job['gen']: return
                if not r.can_refresh(self.workspaces.read(name), job['state']):
                    r.last = None
                    self.event('state', name=name, by='server', client=None, changed=job['changed'], rerun='script', state=job['state'], rev=self.revs.get(name, 0))
                    return
                out = r.refresh(job['state'], job['changed'], None, job['gen'])
            if out['tiles']: send(out['tiles'])
        elif kind == 'prefetch':
            r.prefetch(job['state'], job['changed'], job['gen'])
        elif kind == 'produce':
            self.run_producer(name, job['feed'])

    def watch_loop(self):
        """Files the tiles read: when one changes on disk, a files/changed action, and its tiles are worked out again."""
        while True:
            time.sleep(1.5)
            try:
                seen = {}
                for name, r in list(self.runners.items()):
                    for t in list(getattr(r, 'tiles', {}).values()):
                        for path in t.get('paths') or []: seen.setdefault(path, set()).add(name)
                changed = []
                for path, names in seen.items():
                    try: m = os.stat(path).st_mtime_ns
                    except OSError: continue
                    if path in self.mtimes and self.mtimes[path] != m: changed.append((path, m, names))
                    self.mtimes[path] = m
                for path, m, names in changed:
                    for name in sorted(names):
                        try: self.dispatch(name, {'type': 'files/changed', 'path': path, 'mtime': m}, by='watcher')
                        except BinqError: pass
                    self.after_apply(None, {path}, by='watcher')
            except Exception:
                traceback.print_exc()

    # --- workspaces ------------------------------------------------------------------------------------------
    def runner(self, name):
        with self.lock:
            if name not in self.runners: self.runners[name] = B.Runner(self, name)
            return self.runners[name]

    def history(self, name):
        with self.lock:
            if name not in self.histories:
                self.workspaces.path(name)
                self.histories[name] = History(self.workspaces.root / '.history' / f'{name}.jsonl')
            return self.histories[name]

    def shared(self, name, slices=None):
        """The slices of this bench that the whole project shares (scope 'project'). A proposal keeps its own copy."""
        if is_branch(name): return []
        slices = slices if slices is not None else (self.runinfo.get(name) or {}).get('slices') or {}
        return [k for k, v in slices.items() if v.get('scope') == 'project']

    def overlay(self, name, slices=None):
        """What a run sees besides the script's saved state: slices kept in memory, and the project's shared ones."""
        out = dict(self.memory.get(name) or {})
        for k in self.shared(name, slices):
            if k in self.project: out[k] = self.project[k]
        return out

    def run(self, name, force=False, nested=False):
        source = self.workspaces.read(name)
        if nested:                                  # from inside an eval: a host of its own, so the running one is left alone
            out = B.Runner(self, name).run(source, self.overlay(name))
        else:
            r = self.runner(name)
            if r.last and r.last['script'] == source and not force:
                return {**r.last, 'history': self.history(name).counts(), 'rev': self.revs.get(name, 0), 'proposal': self.proposal_of(name)}
            gen = r.bump()
            out = r.run(source, self.overlay(name), self.budget, gen)
            shared = self.shared(name, out['slices'])
            if shared and any(k in self.project and out['state'].get(k) != self.project[k] for k in shared):
                out = r.run(source, self.overlay(name, out['slices']), self.budget, gen)     # first run: now with the shared values
            if out['pending']: self.enqueue({'kind': 'tiles', 'name': name, 'ids': out['pending'], 'gen': gen})
        self.runinfo[name] = {k: out[k] for k in ('body', 'reads', 'binds', 'slices', 'keys', 'effects', 'ids', 'selectors', 'producers')}
        return {**out, 'history': self.history(name).counts(), 'rev': self.revs.get(name, 0), 'proposal': self.proposal_of(name)}

    def resume(self, name):
        """A dispatch makes newer work (bump): tiles of the last run still being worked out are worked out under it."""
        r = self.runner(name)
        if r.last is None: return
        stuck = [t for t, x in (r.tiles or {}).items() if x.get('status') in ('loading', 'stale') and t in (r.info or {})]
        with self.job_cv:
            queued = next((j for j in self.jobs if j['name'] == name and j['kind'] == 'tiles' and j['gen'] == r.gen), None)
        ids = sorted(set(stuck) | set(queued['ids'] if queued else []))
        if ids: self.enqueue({'kind': 'tiles', 'name': name, 'ids': ids, 'gen': r.gen})

    def info(self, name, source, nested=False):
        """What the last run of this script read and declared; runs it if the script (not its state) changed."""
        info = self.runinfo.get(name)
        if info is None or info['body'] != B.body(source):
            self.run(name, force=True, nested=nested)
            info = self.runinfo[name]
        return info

    def state_now(self, name):
        source = self.workspaces.read(name)
        info = self.runinfo.get(name) or {}
        state, _ = B.read_state(source)
        state = B.tools().store('withInitial', {**state, **self.overlay(name)}, info.get('slices') or {})
        if info.get('ids') is not None:                 # as a run shows it: every tile placed
            state['layout'] = B.normalize(state.get('layout'), info['ids'], state.get('closed') or [])
        return state

    def invalidate(self, name=None):
        for r in list(self.runners.values()):     # everything: a clean host for every bench
            r.invalidate()

    def create(self, name, preset=None, source=None):
        made = self.workspaces.create(name, source=source, preset=preset)
        self.event('workspaces', name=made)
        return made

    def tile_summaries(self, name):
        last = self.runner(name).last or self.run(name, nested=True)
        out = {}
        for tid, t in last['tiles'].items():
            out[tid] = {'kind': t['kind'], 'title': t['title'], 'error': t.get('error'), 'status': t.get('status'), 'preview': preview(t.get('value'))}
        return {'title': last['title'], 'problem': last.get('problem'), 'tiles': out, 'state': last['state']}

    def tile_value(self, name, tid):
        last = self.runner(name).last or self.run(name, nested=True)
        if tid not in last['tiles']: raise BinqError(f"No tile '{tid}'", 'Tiles: ' + ', '.join(last['tiles']))
        t = last['tiles'][tid]
        return {k: t.get(k) for k in ('kind', 'title', 'value', 'evidence', 'error', 'status', 'hash', 'opts')}

    def tile_query(self, name, tid, q):
        """The rest of a tile the page got in part (see wire()): a page of rows, filtered and sorted; the children of a
        tree node (q.path); the intervals in a window; a pivot. js/shapes.js answers, as the page would."""
        t = self.tile_value(name, tid)
        if t['value'] is None: raise BinqError(f"Tile '{tid}' has no value yet.")
        q = dict(q or {})
        count = q.get('count')
        if count is not None and (not isinstance(count, int) or count < 0 or count > 5000): raise BinqError('count is 0 to 5000 items.')
        if q.get('window') and 'opts' not in q: q['opts'] = {k: v for k, v in (t.get('opts') or {}).items() if k in ('start', 'end', 'size', 'label', 'lane')}
        path = str(q.pop('path', '') or '')
        return B.tools().shapes('serve', path, q, key=f"{name}/{tid}/{t['hash']}", value=t['value'])

    # --- actions ------------------------------------------------------------------------------------------------
    def dispatch(self, name, actions, by='person', client=None, nested=False, why=None):
        """Apply actions to a workspace's state: effects (on the server), then reducers; write it; then run the script,
        or build again only the tiles whose reads changed, or nothing (the page draws what is bound)."""
        if isinstance(actions, dict): actions = [actions]
        if not isinstance(actions, list) or not actions or not all(isinstance(a, dict) and isinstance(a.get('type'), str) for a in actions):
            raise BinqError('dispatch() takes an action or a list of them: { type: "nav/goto", fn: "main" }')
        for a in actions:
            if a['type'] == 'feeds/stop': self.stops.add((name, a.get('name')))     # before the lock: a producer may hold it
        runner = self.runner(name)
        if not nested: runner.bump()                                                   # newer work: older work stops
        with runner.lock:
            source = self.workspaces.read(name)
            info = self.info(name, source, nested)
            before = self.state_now(name)
            state, done = before, []
            for a in actions:
                todo = [a]
                if a['type'] in info['effects']:
                    r = B.Runner(self, name) if nested else runner
                    todo = r.effect(source, state, a)
                for a2 in todo:
                    state = B.tools().store('reduce', state, {k: v for k, v in a2.items() if k != 'meta'}, info['slices'], {'ids': info['ids']})
                    done.append(a2)
            state['layout'] = B.normalize(state.get('layout'), info['ids'], state.get('closed') or [])
            changed = B.tools().store('diff', before, state)
            if not changed:
                if not nested: self.resume(name)
                return {'state': state, 'changed': [], 'rerun': False, 'reason': [], 'seq': self.seq, 'rev': self.revs.get(name, 0), 'history': self.history(name).counts()}
            source = self.save_state(name, source, state, info)
            why = why or next((a.get('meta', {}).get('why') for a in done if isinstance(a.get('meta'), dict) and a['meta'].get('why')), None)
            if by in BACKGROUND:                       # a stream, a status: kept short in the log, and not undone
                self.history(name).record('event', by, actions=[{'type': a['type'], **({'items': len(a['items'])} if isinstance(a.get('items'), list) else {k: v for k, v in a.items() if k in ('name', 'status', 'path')})} for a in done], changed=changed)
            else:
                self.history(name).record('do', by, actions=done, before=before, after=state, changed=changed, why=why)
            out = self.after_change(name, source, state, changed, info, by, client, nested)
            for a in done:                             # what actions start on the server
                if a['type'] == 'feeds/start' and a.get('name') in (info.get('producers') or []):
                    self.stops.discard((name, a['name']))
                    self.enqueue({'kind': 'produce', 'name': name, 'feed': a['name']})
            shared = [c for c in changed if c.split('.')[0] in self.shared(name)]
            if shared: self.propagate(name, shared, by)
            return out

    def undo(self, name, by='person', client=None, redo=False, nested=False):
        hist = self.history(name)
        stack = hist.redo if redo else hist.undo
        if not stack: raise BinqError('Nothing to redo' if redo else 'Nothing to undo')
        line = hist.lines[stack[-1]]
        target = patch(self.state_now(name), line['after'] if redo else line['before'], line.get('changed') or [])
        return self.set_state(name, target, by, client, nested, record=('redo' if redo else 'undo', {'of': line['n']}))

    def restore(self, name, n, by='person', client=None, nested=False):
        """The bench as it was after step n of its log (itself a step: it can be undone)."""
        hist = self.history(name)
        if not 0 <= n < len(hist.lines) or 'after' not in hist.lines[n]: raise BinqError(f'There is no step {n} to go back to')
        return self.set_state(name, hist.lines[n]['after'], by, client, nested, record=('do', {'actions': [{'type': 'history/restore', 'n': n}]}))

    def set_state(self, name, target, by, client, nested, record):
        runner = self.runner(name)
        if not nested: runner.bump()
        with runner.lock:
            source = self.workspaces.read(name)
            info = self.info(name, source, nested)
            before = self.state_now(name)
            state = B.tools().store('withInitial', dict(target), info['slices'])
            state['layout'] = B.normalize(state.get('layout'), info['ids'], state.get('closed') or [])
            changed = B.tools().store('diff', before, state)
            source = self.save_state(name, source, state, info)
            kind, extra = record
            if kind == 'do': self.history(name).record('do', by, before=before, after=state, changed=changed, **extra)
            else: self.history(name).record(kind, by, changed=changed, **extra)
            out = self.after_change(name, source, state, changed, info, by, client, nested)
            shared = [c for c in changed if c.split('.')[0] in self.shared(name)]
            if shared: self.propagate(name, shared, by)
            return out

    def save_state(self, name, source, state, info):
        kept = B.tools().store('persistable', state, info['slices'])
        shared = self.shared(name, info['slices'])
        dirty = False
        for k in shared:                                # the project's, not this script's
            if k in state and self.project.get(k) != state[k]: self.project[k], dirty = state[k], True
            kept['kept'].pop(k, None); kept['memory'].pop(k, None)
        if dirty:
            tmp = self.project_path.with_suffix('.tmp')
            tmp.write_text(json.dumps(self.project, indent=1))
            tmp.replace(self.project_path)
        self.memory[name] = kept['memory']
        new = B.write_state(source, kept['kept'])
        if new != source: self.workspaces.write(name, new)
        return new

    def after_change(self, name, source, state, changed, info, by, client, nested):
        """What a change of state costs: the script runs again (it read what changed), the tiles whose builders read
        it are built again, or nothing: the page draws what is bound to it."""
        rev = self.revs[name] = self.revs.get(name, 0) + 1
        touched = B.tools().store('touches', changed, info['reads'])
        r = self.runner(name)
        out = {'state': state, 'changed': changed, 'rerun': False, 'reason': touched, 'rev': rev, 'history': self.history(name).counts()}
        out['gen'] = r.gen
        if touched:
            out['rerun'] = 'script'
            if nested: r.last = None                              # the page runs it again when it asks
            else: out['bench'] = self.run(name, force=True)
        else:
            if r.last is not None: r.last = {**r.last, 'script': source, 'state': state}
            readers = [tid for tid, inf in (r.info or {}).items() if inf['builder'] and B.tools().store('touches', changed, sorted(inf['reads']))]
            if readers and r.last is not None:
                out['rerun'], out['reason'] = 'tiles', sorted({c for tid in readers for c in B.tools().store('touches', changed, sorted(r.info[tid]['reads']))})
                out['rebuilt'] = readers
                if nested or not r.can_refresh(source, state):
                    self.enqueue({'kind': 'refresh', 'name': name, 'state': state, 'changed': changed, 'gen': r.bump() if not nested else r.gen})
                else:
                    res = r.refresh(state, changed, self.budget, r.gen)
                    out['tiles'] = res['tiles']
                    if res['pending']: self.enqueue({'kind': 'tiles', 'name': name, 'ids': res['pending'], 'gen': r.gen})
            if not nested: self.resume(name)
        out['gen'] = r.gen
        out['seq'] = self.event('state', name=name, by=by, client=client, changed=changed, rerun=out['rerun'], state=state, rev=rev,
                                tiles=out.get('tiles') or {}, gen=r.gen, why=self.history(name).lines[-1].get('why') if self.history(name).lines else None)
        return out

    def propagate(self, name, changed, by):
        """Shared slices changed in one bench: every other bench that declares them sees it."""
        for other, inf in list(self.runinfo.items()):
            if other == name: continue
            mine = [c for c in changed if c.split('.')[0] in self.shared(other, inf['slices'])]
            if not mine: continue
            state = self.state_now(other)
            rev = self.revs[other] = self.revs.get(other, 0) + 1
            r = self.runner(other)
            touched = B.tools().store('touches', mine, inf['reads'])
            rerun = False
            if r.last is not None: r.last = {**r.last, 'state': state}
            if touched:
                r.last, rerun = None, 'script'
            elif any(i['builder'] and B.tools().store('touches', mine, sorted(i['reads'])) for i in (r.info or {}).values()):
                rerun = 'tiles'
                self.enqueue({'kind': 'refresh', 'name': other, 'state': state, 'changed': mine, 'gen': r.bump()})
            self.event('state', name=other, by=f'{by} in {name}', client=None, changed=mine, rerun=rerun, state=state, rev=rev, tiles={})

    # --- streams: a producer emits into a feed --------------------------------------------------------------------
    def emit(self, name, feed, items):
        if (name, feed) in self.stops: raise BinqError(f'The feed {feed} was stopped')
        self.dispatch(name, [{'type': f'{feed}/push', 'items': items}], by='producer', nested=True)
        return True

    def run_producer(self, name, feed):
        self.dispatch(name, {'type': 'running/set', 'name': feed, 'status': 'running'}, by='server')
        runner = self.runner(name)
        with runner.lock:
            problem = runner.produce(self.workspaces.read(name), self.state_now(name), feed)
        stopped = (name, feed) in self.stops
        self.stops.discard((name, feed))
        status = 'stopped' if stopped else 'done' if not problem else 'error: ' + problem.splitlines()[0]
        self.dispatch(name, {'type': 'running/set', 'name': feed, 'status': status}, by='server')

    # --- what changed on disk, or was applied: only the tiles that read it ------------------------------------------
    def after_apply(self, name, paths, by='person', nested=False):
        paths = {str(p) for p in paths}
        hit = {}
        for other, r in list(self.runners.items()):
            tiles = getattr(r, 'tiles', None) or {}
            affected = [tid for tid, t in tiles.items() if paths & set(t.get('paths') or [])]
            r.forget(paths, {k for tid in affected for k in r.info.get(tid, {}).get('keys', ())})
            if not affected or r.last is None: continue
            if any(not r.info[tid]['builder'] and 'value' in (r.info[tid].get('spec') or {}) for tid in affected if tid in r.info):
                r.last = None                                       # decoded while the script ran: it runs again
                hit[other] = affected
                self.event('state', name=other, by=by, client=None, changed=['files'], rerun='script', state=self.state_now(other), rev=self.revs.get(other, 0), tiles={})
                continue
            hit[other] = affected
            for tid in affected: tiles[tid] = {**tiles[tid], 'status': 'stale'}
            busy = nested and other == name                      # its host is running the eval that applied
            gen = r.gen if busy else r.bump()
            pending = sorted(set(affected) | {t for t, x in tiles.items() if x.get('status') in ('loading', 'stale')})
            self.event('tiles', name=other, gen=gen, tiles={tid: tiles[tid] for tid in affected})
            self.enqueue({'kind': 'tiles', 'name': other, 'ids': pending, 'gen': gen})
        self.event('invalidated', paths=sorted(paths), tags=sorted(f'file:{Path(x).name}' for x in paths), by=by, tiles=hit)
        return hit

    def refresh_tiles(self, name, ids, nested=False):
        """Work these tiles out again from scratch (their memo entries are dropped)."""
        r = self.runner(name)
        if r.last is None: self.run(name, nested=nested) if not nested else None
        with r.lock:
            ids = [i for i in ids if i in r.info] or list(r.info)
            r.forget((), {k for tid in ids for k in r.info[tid]['keys']})
            for tid in ids: r.info[tid]['keys'] = set()
            gen = r.gen if nested else r.bump()
            for tid in ids:
                if tid in r.tiles: r.tiles[tid] = {**r.tiles[tid], 'status': 'stale'}
        self.enqueue({'kind': 'tiles', 'name': name, 'ids': ids, 'gen': gen})
        return {'refreshing': ids, 'gen': gen}

    def prefetch(self, name, actions):
        """The page may go there next (a hovered call): warm what the tiles would need, in the background."""
        r = self.runner(name)
        info = self.runinfo.get(name)
        if r.last is None or info is None: return {'prefetch': False, 'why': 'the bench has not run'}
        state = before = self.state_now(name)
        try:
            for a in actions: state = B.tools().store('reduce', state, a, info['slices'], {'ids': info['ids']})
        except BinqError as exc:
            return {'prefetch': False, 'why': str(exc)}
        changed = B.tools().store('diff', before, state)
        if not changed: return {'prefetch': False, 'why': 'nothing would change'}
        if B.tools().store('touches', changed, info['reads']):
            return {'prefetch': False, 'why': 'the script itself reads it: write the tiles as builders (s => tile) to prefetch'}
        self.enqueue({'kind': 'prefetch', 'name': name, 'state': state, 'changed': changed, 'gen': r.gen})
        return {'prefetch': True, 'changed': changed}

    # --- docs of the bench: every word with its doc, and what refers to what ------------------------------------------
    def bench_docs(self, name):
        last = self.runner(name).last or self.run(name, nested=True)
        docs = last.get('docs') or {}
        d = lambda what, key: ((docs.get(what) or {}).get(key) or {})
        tiles = last.get('tiles') or {}
        keys = last.get('keys') or {}
        def touches(path, reads): return any(r == path or r.startswith(path + '.') or path.startswith(r + '.') for r in reads)
        def readers(path):
            out = []
            for tid, t in tiles.items():
                reads = set(t.get('reads') or [])
                if t.get('bound'): reads.add(t['bound'])
                sync = (t.get('opts') or {}).get('sync')
                if sync: reads.add('nav' if sync is True else sync)
                if touches(path, reads): out.append(f'Tiles.{tid}')
            if touches(path, last.get('reads') or []): out.append('Tiles.(the script)')
            return out
        key_of = lambda typ: [k for k, acts in keys.items() if any(a.get('type') == typ for a in acts)]
        types = []
        b = d('bench', last.get('title'))
        types.append({'name': 'Tiles', 'kind': 'bench', 'summary': b.get('summary') or f"The tiles of {last.get('title')}.", 'details': b.get('details'), 'size': 'varies', 'fields': [
            {'name': tid, 'anchor': f'Tiles.{tid}', 'type': f"ui.{t.get('kind')}", 'offset': None, 'size': 'varies',
             'summary': ((t.get('opts') or {}).get('doc') or {}).get('summary') if isinstance((t.get('opts') or {}).get('doc'), dict) else (t.get('opts') or {}).get('doc'),
             'readsTo': sorted({(r.split('.')[0] if not r.startswith(('derived.', 'tiles.')) else r.split('.')[0] + '.' + r.split('.')[1]) for r in (t.get('reads') or []) + ([t['bound']] if t.get('bound') else [])}),
             'details': 'built alone when what it reads changes' if t.get('builder') else ('drawn by the page from the state' if t.get('bound') else 'built by the script')}
            for tid, t in tiles.items()]})
        slices = dict(last.get('slices') or {})
        if 'nav' not in slices: slices['nav'] = {'cursor': True}
        for k, v in slices.items():
            kind = 'cursor' if v.get('cursor') else 'feed' if v.get('feed') else 'slice'
            reducers = ['goto', 'back', 'forward'] if kind == 'cursor' else ['push', 'clear'] if kind == 'feed' else sorted(v.get('reducers') or {})
            types.append({'name': k, 'kind': kind, 'summary': d('slice', k).get('summary') or f'A {kind} of the bench.', 'details': d('slice', k).get('details'),
                          'size': 'varies', 'usedBy': readers(k), 'spec': ('shared by every bench of the project' if v.get('scope') == 'project' else None),
                          'fields': [{'name': f'{k}/{r}', 'anchor': f'{k}.{k}/{r}', 'type': 'action', 'offset': None, 'size': 'varies',
                                      'summary': d('action', f'{k}/{r}').get('summary') or (d('effect', f'{k}/{r}').get('summary') and f"effect: {d('effect', f'{k}/{r}')['summary']}"),
                                      'keysTo': key_of(f'{k}/{r}')} for r in reducers]})
        for x in last.get('selectors') or []:
            n = x['name']
            types.append({'name': f'derived.{n}', 'kind': 'selector', 'summary': d('selector', n).get('summary') or 'A selector: worked out from the state, in the page and on the server.',
                          'size': 'varies', 'usedBy': readers(f'derived.{n}'), 'fields': []})
        if keys:
            types.append({'name': 'Keys', 'kind': 'keys', 'summary': 'Keyboard shortcuts of this bench.', 'size': 'varies', 'fields': [
                {'name': combo, 'anchor': f'Keys.{combo}', 'type': 'key', 'offset': None, 'size': 'varies', 'summary': d('key', combo).get('summary'),
                 'readsTo': sorted({a.get('type', '').split('/')[0] for a in acts})} for combo, acts in keys.items()]})
        params = last.get('params') or []
        if params:
            types.append({'name': 'Parameters', 'kind': 'params', 'summary': 'Controls the script reads.', 'size': 'varies', 'fields': [
                {'name': p['name'], 'anchor': f"Parameters.{p['name']}", 'type': p.get('kind'), 'offset': None, 'size': 'varies', 'summary': (p.get('doc') or {}).get('summary') if isinstance(p.get('doc'), dict) else p.get('doc'), 'units': None,
                 'values': [{'name': str(c), 'value': c} for c in (p.get('choices') or [])] or None, 'readBy': readers(f"params.{p['name']}")} for p in params]})
        for kind in ('effect', 'producer'):
            for k, v in (docs.get(kind) or {}).items():
                if kind == 'effect' and any(t['name'] == k.split('/')[0] for t in types): continue
                types.append({'name': f'{kind}: {k}', 'kind': kind, 'summary': v.get('summary'), 'size': 'varies', 'fields': []})
        return {'root': last.get('title'), 'types': types, 'refs': [], 'index': [{'term': t['name'], 'anchor': t['name'], 'kind': t['kind']} for t in types]}

    # --- provenance: who last changed a path of the state, and why --------------------------------------------------
    def blame(self, name, paths=None):
        hist = self.history(name)
        if not paths:
            paths = sorted({'.'.join(c.split('.')[:2]) for line in hist.lines for c in line.get('changed') or []})
        out = {}
        for p in paths:
            for line in reversed(hist.lines):
                if line['kind'] not in ('do', 'undo', 'redo', 'event') or not any(related(c, p) for c in line.get('changed') or []): continue
                out[p] = {'n': line['n'], 'kind': line['kind'], 'by': line['by'], 'time': line['time'], 'why': line.get('why'),
                          'types': [a.get('type') for a in line.get('actions') or []] or ([f"{line['kind']} #{line.get('of')}"] if line.get('of') is not None else [])}
                break
        return out


    def mutate(self, name, r, actor='person', nested=False):
        """One change to a workspace from workspace.* or the old /state API: state changes are actions; the rest edit the script."""
        op = r['op']
        simple = {
            'select': lambda: {'type': 'selection/set', 'id': r['id'], 'value': r.get('value')},
            'setParam': lambda: {'type': 'params/set', 'name': r['name'], 'value': r['value']},
            'setLayout': lambda: {'type': 'layout/set', 'layout': r['layout']},
            'dock': lambda: {'type': 'layout/dock', 'id': r['id'], 'where': r['where'], 'target': r.get('target')},
            'close': lambda: {'type': 'layout/close', 'id': r['id']},
            'openTile': lambda: {'type': 'layout/open', 'id': r['id']},
        }
        if op in simple:
            out = self.dispatch(name, [simple[op]()], by=actor, nested=nested)
            return {'op': op, **out}
        runner = self.runner(name)
        with runner.lock:
            source = self.workspaces.read(name)
            if op == 'write':
                problem = B.tools().check(r['source'])
                if problem and not r.get('force'): raise BinqError('The new script does not parse: ' + problem, 'Fix it, or write it with { force: true }')
                source = r['source']
            elif op == 'edit':
                count = source.count(r['old'])
                if count != 1: raise BinqError(f"workspace.edit(): the text to replace is in the script {count} times, not once", 'Give more of the text around it')
                source = source.replace(r['old'], r['new'])
                problem = B.tools().check(source)
                if problem: raise BinqError('After that edit the script does not parse: ' + problem)
            elif op == 'addTile':
                source = B.add_tile(source, r['id'], r['expr'])
            elif op == 'removeTile':
                source = B.remove_tile(source, r['id'])
            elif op == 'title':
                raise BinqError('Change the title in the script: ui.bench(title, …)')
            else:
                raise BinqError(f"No workspace operation '{op}'")
            self.workspaces.write(name, source)
            self.history(name).record('script', actor, op=op)
            seq = self.event('script', name=name, by=actor, op=op)
            result = {'op': op, 'seq': seq}
        if op == 'addTile' and (r.get('dock') or r.get('near')):
            try:
                self.dispatch(name, [{'type': 'layout/dock', 'id': r['id'], 'where': r.get('dock') or 'right', 'target': r.get('near')}], by=actor, nested=nested)
            except BinqError:
                pass                                              # the tile is there; it was only not docked where asked
        if op == 'removeTile':
            try: self.dispatch(name, [{'type': 'selection/set', 'id': r['id'], 'value': None}], by=actor, nested=nested)
            except BinqError: pass
        return result

    # --- proposals: the agent changes a copy of the bench; the person looks at it, then accepts or rejects it -----------
    def proposal_of(self, name):
        if is_branch(name): return {'of': name[:-len(BRANCH)]}
        b = name + BRANCH
        if not self.workspaces.exists(b): return None
        main, mine = self.workspaces.read(name), self.workspaces.read(b)
        meta = self.branch_meta(name)
        return {'branch': b, 'script': B.body(main) != B.body(mine),
                'changed': B.tools().store('diff', B.read_state(main)[0], B.read_state(mine)[0]),
                'steps': len(self.history(b).lines), 'behind': meta.get('base') != digest(main), 'since': meta.get('time')}

    def branch_meta(self, name):
        try: return json.loads((self.workspaces.root / '.proposals' / f'{name}.json').read_text())
        except (OSError, ValueError): return {}

    def propose(self, name):
        """The proposal for this bench (made from it now if there is none): where the agent works when it proposes."""
        if is_branch(name): return name
        b = name + BRANCH
        if not self.workspaces.exists(b):
            source = self.workspaces.read(name)
            self.workspaces.write(b, source)
            meta = self.workspaces.root / '.proposals' / f'{name}.json'
            meta.parent.mkdir(parents=True, exist_ok=True)
            meta.write_text(json.dumps({'base': digest(source), 'time': time.time()}))
            self.event('proposal', name=name, what='opened', proposal=self.proposal_of(name))
        return b

    def settle(self, name, accept, by='person'):
        b = name + BRANCH
        if not self.workspaces.exists(b): raise BinqError(f'{name} has no proposal')
        if accept:
            runner = self.runner(name)
            runner.bump()
            with runner.lock:
                before = self.workspaces.read(name)
                self.workspaces.write(name, self.workspaces.read(b))
                self.history(name).record('script', by, op='accept', why='the agent\'s proposal', previous=before,
                                          steps=[{k: x.get(k) for k in ('kind', 'by', 'actions', 'op', 'why', 'changed')} for x in self.history(b).lines][-50:])
        self.workspaces.path(b).unlink(missing_ok=True)
        (self.workspaces.root / '.proposals' / f'{name}.json').unlink(missing_ok=True)
        (self.workspaces.root / '.history' / f'{b}.jsonl').unlink(missing_ok=True)
        with self.lock:
            self.runners.pop(b, None); self.histories.pop(b, None); self.runinfo.pop(b, None); self.memory.pop(b, None)
        self.event('proposal', name=name, what='accepted' if accept else 'rejected', proposal=None)
        if accept: self.event('script', name=name, by=by, op='accept')
        return {'accepted' if accept else 'rejected': b}

    # --- what the agent sees ---------------------------------------------------------------------------------
    def context(self, name):
        try:
            last = self.run(name)
        except BinqError as exc:
            return {'name': name, 'problem': str(exc)}
        return {
            'name': name, 'title': last['title'], 'script': last['script'], 'problem': last.get('problem'),
            'tiles': {k: {'kind': t['kind'], 'error': t.get('error'), 'preview': preview(t.get('value'))} for k, t in last['tiles'].items()},
            'selection': last['state'].get('selection') or {}, 'nav': {k: last['state'].get('nav', {}).get(k) for k in ('fn', 'address')},
            'params': last['params'], 'slices': list(last.get('slices') or {}),
        }


# --- the wire: big tile values go to the page in part, and the page asks for the rest (tile_query) ---------------------
ROWS, PAGE, CHILDREN, NODES = 2000, 500, 300, 20000
TAIL = ('log',)                                  # widgets that start at the end of their rows


def trim_tree(node, at, budget):
    """A tree with at most CHILDREN children a node and about NODES nodes in all; a cut node says how many it has
    (__more) and where they are (__at), for the page to ask."""
    out = dict(node)
    kids = node.get('children')
    if isinstance(kids, list):
        keep = min(len(kids), CHILDREN, max(budget[0], 0))
        budget[0] -= keep
        out['children'] = [trim_tree(k, f'{at}{"." if at else ""}children.{i}', budget) if isinstance(k, dict) else k for i, k in enumerate(kids[:keep])]
        if keep < len(kids):
            out['__more'] = len(kids)
            out['__at'] = f'{at}{"." if at else ""}children'
    return out


def tree_size(node, most):
    n, todo = 0, [node]
    while todo and n <= most:
        x = todo.pop()
        n += 1
        if isinstance(x, dict) and isinstance(x.get('children'), list): todo.extend(x['children'])
    return n


def trim_tile(t):
    v = t.get('value')
    if isinstance(v, list) and len(v) > ROWS:
        tail = t.get('kind') in TAIL
        out = {**t, 'value': v[-PAGE:] if tail else v[:PAGE], 'page': {'total': len(v), 'sent': PAGE, 'from': len(v) - PAGE if tail else 0}}
        if t.get('kind') in ('ranges', 'timeline'):
            try:
                opts = {k: x for k, x in (t.get('opts') or {}).items() if k in ('start', 'end', 'size', 'label', 'lane')}
                out['overview'] = B.tools().shapes('serve', '', {'overview': True, 'opts': opts}, key=f"wire/{t.get('hash')}", value=v)
            except Exception:
                pass
        return out
    if isinstance(v, dict) and isinstance(v.get('children'), list) and tree_size(v, NODES + CHILDREN) > NODES:
        return {**t, 'value': trim_tree(v, '', [NODES])}
    return t


def wire(x, depth=0):
    """What the page gets: the same, with big tile values cut (rows past ROWS, trees past NODES)."""
    if depth > 6: return x
    if isinstance(x, dict):
        if 'hash' in x and 'kind' in x and 'value' in x and 'id' in x: return trim_tile(x)
        return {k: wire(v, depth + 1) for k, v in x.items()}
    if isinstance(x, list) and len(x) < 200: return [wire(v, depth + 1) for v in x]
    return x


def preview(v, limit=400):
    try:
        text = json.dumps(v, ensure_ascii=False, default=str)
    except Exception:
        text = str(v)
    if isinstance(v, list): text = f'{len(v)} items: ' + text
    return text if len(text) <= limit else text[:limit] + '…'


# --- HTTP ----------------------------------------------------------------------------------------------------
class Handler(BaseHTTPRequestHandler):
    app: App = None
    server_version = 'ninq-ui'

    def log_message(self, fmt, *args):
        if self.app.config.get('verbose'): super().log_message(fmt, *args)

    def send_json(self, value, status=200):
        body = json.dumps(value, ensure_ascii=False, default=str).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def body(self):
        n = int(self.headers.get('Content-Length') or 0)
        if n > MAX_BODY: raise BinqError('Request too large')
        return json.loads(self.rfile.read(n) or b'{}')

    def do_GET(self):
        self.route('GET')

    def do_POST(self):
        self.route('POST')

    def do_PUT(self):
        self.route('PUT')

    def route(self, method):
        url = urlparse(self.path)
        parts = [unquote(p) for p in url.path.strip('/').split('/') if p]
        query = {k: v[-1] for k, v in parse_qs(url.query).items()}
        try:
            if method == 'GET' and (not parts or parts[0] in ('static', 'favicon.ico')): return self.static(parts)
            if not parts or parts[0] != 'api': return self.send_json({'error': 'not found'}, 404)
            self.send_json(wire(self.api(method, parts[1:], query)))
        except BinqError as exc:
            self.send_json({'error': str(exc)}, 400)
        except Exception as exc:
            traceback.print_exc()
            self.send_json({'error': f'{type(exc).__name__}: {exc}'}, 500)

    def static(self, parts):
        rel = 'index.html' if not parts else '/'.join(parts[1:])
        if rel == 'store.js':                       # the store: the same file the server runs
            return self.send_file(STORE)
        if rel == 'shapes.js':                      # the shapes of values: the same file the server runs
            return self.send_file(STORE.with_name('shapes.js'))
        path = (STATIC / rel).resolve()
        if STATIC.resolve() not in path.parents and path != STATIC.resolve() / 'index.html' or not path.is_file():
            return self.send_json({'error': 'not found'}, 404)
        return self.send_file(path)

    def send_file(self, path):
        data = path.read_bytes()
        self.send_response(200)
        self.send_header('Content-Type', (mimetypes.guess_type(path.name)[0] or 'application/octet-stream') + ('; charset=utf-8' if path.suffix in ('.js', '.css', '.html') else ''))
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(data)

    def api(self, method, parts, query):
        app = self.app
        if parts == ['info']:
            return {'workspaces': app.workspaces.list(), 'presets': B.presets(), 'seq': app.seq,
                    'agent': app.agent.describe(), 'config': {k: app.config.get(k) for k in ('toy', 'allow')}}
        if parts == ['project']:
            return {'state': app.project, 'shared': {n: app.shared(n) for n in app.runinfo if app.shared(n)}}
        if parts == ['events']:
            return app.since(int(query.get('since', 0)), wait=float(query.get('wait', 0)))
        if parts == ['workspaces']:
            if method == 'POST':
                b = self.body()
                return {'name': app.create(b['name'], preset=b.get('preset'), source=b.get('source'))}
            return app.workspaces.list()
        if parts == ['agent']:
            if method == 'POST':
                b = self.body()
                return app.agent.send(b['message'], b.get('workspace'), mode=b.get('mode', 'ask'))
            return app.agent.entries(int(query.get('since', 0)))
        if parts == ['agent', 'stop'] and method == 'POST':
            return app.agent.stop()
        if parts == ['agent', 'reset'] and method == 'POST':
            return app.agent.reset()
        if len(parts) >= 2 and parts[0] == 'ws':
            name = parts[1]
            rest = parts[2:]
            if not rest and method == 'GET':
                return app.run(name, force=query.get('force') == '1')
            if rest == ['script'] and method == 'PUT':
                b = self.body()
                app.mutate(name, {'op': 'write', 'source': b['source'], 'force': b.get('force', True)}, actor='person')
                return {**app.run(name), 'seq': app.seq}
            if rest == ['state'] and method == 'POST':
                b = self.body()
                app.mutate(name, b, actor='person')
                return {**app.run(name), 'seq': app.seq}
            if rest == ['state'] and method == 'GET':
                return {'state': app.state_now(name), 'seq': app.seq, 'history': app.history(name).counts()}
            if rest == ['dispatch'] and method == 'POST':
                b = self.body()
                return app.dispatch(name, b.get('actions'), by=b.get('by') or 'person', client=b.get('client'), why=b.get('why'))
            if rest == ['prefetch'] and method == 'POST':
                return app.prefetch(name, self.body().get('actions') or [])
            if rest == ['refresh'] and method == 'POST':
                return app.refresh_tiles(name, self.body().get('ids') or [])
            if rest == ['docs'] and method == 'GET':
                return app.bench_docs(name)
            if len(rest) == 3 and rest[0] == 'tiles' and rest[2] == 'query' and method == 'POST':
                return app.tile_query(name, rest[1], self.body())
            if rest == ['blame'] and method == 'GET':
                return app.blame(name, [x for x in query.get('paths', '').split(',') if x] or None)
            if rest == ['restore'] and method == 'POST':
                b = self.body()
                return app.restore(name, int(b['n']), by='person', client=b.get('client'))
            if rest == ['proposal'] and method == 'GET':
                return {'proposal': app.proposal_of(name)}
            if rest in (['proposal', 'accept'], ['proposal', 'reject']) and method == 'POST':
                out = app.settle(name, rest[1] == 'accept')
                return {**out, 'bench': app.run(name, force=True) if rest[1] == 'accept' else None}
            if rest in (['undo'], ['redo']) and method == 'POST':
                b = self.body()
                return app.undo(name, by='person', client=b.get('client'), redo=rest == ['redo'])
            if rest == ['history'] and method == 'GET':
                return {'history': app.history(name).list(int(query.get('limit', 50))), **app.history(name).counts()}
            if rest == ['apply'] and method == 'POST':
                b = self.body()
                runner = app.runner(name)
                runner.bump()
                results, paths = runner.apply(app.workspaces.read(name), b['tile'], b.get('index'), app.overlay(name))
                runner.last = None                                  # its host ran the script to apply: run it again
                hit = app.after_apply(name, paths)
                app.event('applied', name=name, tile=b['tile'], paths=sorted(paths), tiles=hit)
                return {'results': results, 'bench': app.run(name, force=True), 'seq': app.seq, 'invalidated': hit}
            if rest == ['eval'] and method == 'POST':
                b = self.body()
                out = app.runner(name).eval(app.workspaces.read(name), b['code'], app.overlay(name))
                app.event('eval', name=name, by='person')
                return out
        raise BinqError(f"No API {method} /{'/'.join(parts)}")


def serve(config, host='127.0.0.1', port=8765, ready=None):
    app = App(config)
    handler = type('H', (Handler,), {'app': app})
    httpd = ThreadingHTTPServer((host, port), handler)
    httpd.daemon_threads = True
    if ready: ready(httpd, app)
    try:
        httpd.serve_forever()
    finally:
        httpd.server_close()
    return app
