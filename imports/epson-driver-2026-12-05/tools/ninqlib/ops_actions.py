"""Actions as engine operations: dry run by default, done with --apply, blocked by gates."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

from binqlib import engine as E
from binqlib import epson
from binqlib.engine import Fn, Hit, binary, op
from binqlib.errors import BinqError

from . import actions as A
from .ops import gate_check


def record(g, status, **more):
    g.host.actions.append((status, 1))
    return {**more, 'status': status}


def content_text(g, fmt, content, options):
    if fmt == 'json': return json.dumps(g.json(content), indent=2, ensure_ascii=False) + '\n'
    if fmt == 'text': return content if isinstance(content, str) else json.dumps(g.json(content), indent=2, ensure_ascii=False) + '\n'
    if fmt == 'markdown': return A.markdown(g.json(content), options.get('title'))
    name = options.get('name') or 'layout'
    if fmt == 'python': return A.python_module(content, name, options.get('source'))
    if fmt == 'c': return A.c_header(content, name, options.get('source'))
    raise BinqError(f'emit has no format {fmt!r}')


@op('emit')
def _(g, a):
    g.evidence.volatile = True
    fmt, path, options = g.value(a['format']), g.value(a['path']), g.value(a['options']) or {}
    text = content_text(g, fmt, g.value(a['content']), options)
    data = text.encode()
    info = {'action': f'emit.{fmt}', 'path': path, 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()}
    if g.host.plan_only or not g.host.apply: return record(g, 'would write', **info)
    real = g.host.may_write(path)
    real.parent.mkdir(parents=True, exist_ok=True)
    unchanged = real.is_file() and real.read_bytes() == data
    if not unchanged: real.write_bytes(data)
    return record(g, 'unchanged' if unchanged else 'written', **info)


def address_of(g, where):
    if isinstance(where, Fn): return where.address, where
    if isinstance(where, Hit): return where.event.addr, where.fn
    if isinstance(where, int): return where, None
    if isinstance(where, str): return int(where, 16), None
    raise BinqError(f'A patch goes at a function, a match or an address, not a {type(where).__name__}')


def changes_of(g, b, raw):
    out = []
    for c in raw:
        at, _ = address_of(g, c['where'])
        c = {**c}
        if c['kind'] == 'jump': c['to'] = address_of(g, c['to'])[0]
        out.append((at, c))
    return out


@op('patch.binary')
def _(g, a):
    """The patched copy, opened as a binary, so it can be asked questions."""
    b = binary(g, a, 'target')
    data, _ = A.patched_bytes(b, changes_of(g, b, g.value(a['changes'])))
    folder = g.host.state / 'tmp'
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f'{b.file.path.name}.{hashlib.sha256(data).hexdigest()[:16]}'
    if not path.exists(): path.write_bytes(data)
    if folder.resolve() not in g.host.read_roots: g.host.read_roots.append(folder.resolve())
    from binqlib.elf import open_program
    copy = open_program(path)
    g.files[path.resolve()] = copy
    return copy.arch(b.arch)


@op('patch')
def _(g, a):
    g.evidence.volatile = True
    b = binary(g, a, 'target')
    changes = changes_of(g, b, g.value(a['changes']))
    if not changes: raise BinqError('The patch has no changes.', "For example: patch(b).at(b.fn('f')).ret(0)")
    path = g.value(a['path'])
    for gate in a['gates']['v']:
        gv = gate['v']
        why = gate_check(g, gv['answer'], g.value(gv['atLeast']), g.value(gv['missing']))
        if why: return record(g, 'blocked', action='patch', path=path, why=why)
    data, described = A.patched_bytes(b, changes)
    for (at, _), d in zip(changes, described):
        name = b.function_names.get(at)
        if name: d['function'] = name
    checks = []
    for i, check in enumerate(a['checks']['v']):
        g.stack.append(E.Evidence())
        try:
            v = g.json(g.value(check))
        except BinqError as exc:
            v = {'answer': 'unknown', 'why': str(exc)}
        finally:
            g.stack.pop()          # the patched copy's evidence stays with the check
        answer = v.get('answer') if isinstance(v, dict) else ('yes' if v is True else 'no' if v is False else 'unknown')
        checks.append({'check': i + 1, 'answer': answer, **({'basis': v['basis']} if isinstance(v, dict) and v.get('basis') else {}),
                       **({'why': v['why']} if isinstance(v, dict) and v.get('why') else {})})
    info = {'action': 'patch', 'path': path, 'changes': described, 'verified': checks}
    if any(c['answer'] != 'yes' for c in checks): return record(g, 'failed verification', **info)
    if g.host.plan_only or not g.host.apply:
        return record(g, 'would write', **info, signing='not signed (dry run)', sha256=hashlib.sha256(data).hexdigest())
    real = g.host.may_write(path)
    real.parent.mkdir(parents=True, exist_ok=True)
    real.write_bytes(data)
    real.chmod(b.file.path.stat().st_mode & 0o777 | 0o700)
    signing = A.sign(real, b, 'sign' in g.host.allow)
    return record(g, 'written', **info, sha256=A.sha(real), signing=signing)


@op('install')
def _(g, a):
    g.evidence.volatile = True
    source = g.value(a['source'])
    to = g.value(a['to'])
    target = Path(epson.resolve(to, g.host.swaps)).resolve() if isinstance(to, str) else None
    if target is None or not target.is_file(): raise BinqError(f'install(): {to} is not a file')
    if isinstance(source, dict):
        if source.get('status') not in ('written', 'unchanged', 'would write'):
            return record(g, 'blocked', action='install', to=str(target), why=f"the source was not written ({source.get('status')})")
        path = Path(source['path'])
    else:
        path = Path(str(source))
    info = {'action': 'install', 'to': str(target), 'from': str(path)}
    if g.host.plan_only or not g.host.apply: return record(g, 'would install', **info)
    if not path.is_file(): return record(g, 'blocked', **info, why=f'{path} does not exist')
    g.host.need('install')
    g.host.may_write(target)
    manifest = A.install(g.host.state, path, target)
    return record(g, 'installed', **info, backup=manifest['backup'], rollback=f"ninq rollback {manifest['id']}")


@op('ask.user')
def _(g, a):
    g.evidence.volatile = True
    g.evidence.lower('stated')
    if g.host.plan_only or not g.host.apply:
        return E.Unknown('not asked (dry run)')
    answer = g.host.ask_user(g.value(a['question']), g.value(a['id']), g.value(a['choices']))
    return {'question': g.value(a['question']), 'answer': answer, 'basis': 'stated', 'by': g.host.actor.get('id'), 'at': A.time.strftime('%Y-%m-%dT%H:%M:%SZ', A.time.gmtime())}


@op('experiment')
def _(g, a):
    g.evidence.volatile = True
    name, test = g.value(a['name']), g.value(a['test'])
    observe = a['observe']
    q = observe if observe['k'] != 'ref' else g.nodes[observe['id']]['args']
    choices = g.value(q['choices']) if 'choices' in q else None
    choices = choices or ['yes', 'no']
    meaning = {choices[0]: 'supports ours', **({choices[1]: 'supports theirs'} if len(choices) > 1 else {}), **{c: 'no evidence' for c in choices[2:]}}
    base = {'experiment': name, 'test': test, 'if': meaning}
    if g.host.plan_only or not g.host.apply:
        return record(g, 'designed', **base, next='run with --apply to do it and ask')
    ran = None
    run = g.value(a['run'])
    if run:
        saved = {k: getattr(g, k) for k in ('nodes', 'keys', 'stack', 'bound')}
        try:
            ran = g.host.call_live(run['id'], test)
        finally:
            for k, v in saved.items(): setattr(g, k, v)
    observed = g.value(observe)
    if isinstance(observed, E.Unknown): raise BinqError('The experiment needs an answer.')
    supports = {'supports ours': 'ours', 'supports theirs': 'theirs'}.get(meaning.get(observed['answer']), 'neither')
    line = {'experiment': name, 'test': test, 'ran': ran, 'observed': observed, 'supports': supports}
    log = g.host.state / 'evidence.jsonl'
    log.parent.mkdir(parents=True, exist_ok=True)
    with log.open('a') as f: f.write(json.dumps(line, ensure_ascii=False) + '\n')
    count = sum(1 for _ in log.open())
    return record(g, 'done', **{k: v for k, v in line.items() if k != 'test'}, test=test, recorded=f'{log} line {count}')
