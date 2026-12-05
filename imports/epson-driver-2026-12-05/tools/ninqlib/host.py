"""Run one ninq script: binq's host, with operators rewritten, actions, and kept answers."""
from __future__ import annotations

import json
from pathlib import Path

import quickjs

from binqlib import epson
from binqlib.errors import BinqError
from binqlib.host import MEMORY, OFFSET, PRELUDE, Host, first_line

from . import ops  # noqa: F401  (registers ninq's operations with binq's engine)
from .layer import Layers

JS = Path(__file__).with_name('js')
ABILITIES = ('oracle', 'printer-status', 'print', 'write-db', 'install', 'sign', 'debug', 'ask')


# 'epson:Name@13.50' names one version of an Epson file; --swap (or --toy) says where it is.
_resolve = epson.resolve


DEMOS = {}          # 'demo:name[@version]' -> path; filled by demos.build() (ninq --toy, ninq ui)


def resolve(path, swaps=None):
    if isinstance(path, str) and path.startswith('demo:'):
        if path in DEMOS: return Path(DEMOS[path])
        known = sorted(DEMOS) or ['(none built: use --toy)']
        raise BinqError(f"No demo file is called '{path[5:]}'", 'Demos: ' + ', '.join(k[5:] for k in known))
    if isinstance(path, str) and path.startswith('epson:'):
        name, _, rest = path[6:].partition('/')
        if '@' in name:
            if swaps and name in swaps:
                base = Path(swaps[name])
                return base / rest if rest else base
            raise BinqError(f"No file is given for '{name}'", f'Use --swap {name}=PATH, or --toy for the toy driver')
    return _resolve(path, swaps)


epson.resolve = resolve

# Kept answers depend on ninq's own source too.
from binqlib import cache as _cache  # noqa: E402

def _ninq_source():
    import hashlib
    here = Path(__file__).resolve().parent
    h = hashlib.sha256(_cache.SOURCE.encode())
    for p in sorted([*here.glob('**/*.py'), *here.glob('js/*.js')]):
        h.update(f'{p.relative_to(here)}\0'.encode() + hashlib.sha256(p.read_bytes()).digest())
    return h.hexdigest()


_cache.SOURCE = _ninq_source()
_cache.resolve = resolve
_cache.VERSIONS = {**_cache.VERSIONS, 'ninq_backend': __import__('os').environ.get('NINQ_BACKEND', '')}



NAV_INITIAL = {'fn': None, 'address': None, 'back': [], 'forward': []}

class NinqHost(Host):
    def __init__(self, script=None, params=None, allow=(), read=(), write=(), out=print, list_params=False, swaps=None, plan_only=False,
                 strict=False, cache=None, apply=False, answers=None, state=None, actor=None):
        swaps = dict(swaps or {})
        versioned = {k: v for k, v in swaps.items() if '@' in k}
        plain = {k: v for k, v in swaps.items() if '@' not in k}
        super().__init__(script, params, allow, read, write, out, list_params, plain, plan_only, strict, cache)
        for name, path in versioned.items():
            if name.split('@')[0] not in epson.FILES: raise BinqError(f"No Epson file is called '{name.split('@')[0]}'")
            self.swaps[name] = Path(path).resolve()
            self.read_roots.append(Path(path).resolve())
        self.apply = apply
        self.answers = dict(answers or {})
        self.state = Path(state or Path.cwd() / '.ninq')
        self.layers = Layers(self.state / 'layers')
        import ninqlib.layer as _layer
        _layer.CURRENT = self.layers
        self.capture = None         # set while an edit() session evaluates a change
        self.steps = {}             # layer path -> the undo step this run writes into
        self.report_evidence = []   # one entry per report(): basis, assumptions, unchecked calls, files read
        self.actor = actor or {'id': 'wesen', 'kind': 'person'}
        self.actions = []           # what actions did or would do, for the summary line
        self.kept = {}
        self.editing = {}           # edit() sessions
        self.debuggers = {}

    def need(self, ability):
        if ability not in ABILITIES: raise BinqError(f"ninq has no ability '{ability}'")
        super().need(ability)

    # --- running -----------------------------------------------------------------------------------------
    def context(self):
        js = quickjs.Context()
        js.set_memory_limit(MEMORY)
        js.set_max_stack_size(8 * 1024 * 1024)
        js.add_callable('__host', self.door)
        js.eval('globalThis.__keep_internals = true')
        js.eval(PRELUDE.read_text())
        self.live = js.get('__live')
        js.eval('delete globalThis.__live')
        for name in ('vendor/acorn.js', 'rewrite.js', 'ninq.js', 'fmt.js', 'fmt_formats.js', 'fmt_tools.js', 'ui.js'):
            js.eval((JS / name).read_text())
        self.js = js
        return js

    def rewrite(self, source):
        return self.js.get('__ninq_rewrite')(source)

    def execute(self, source, name='script.js'):
        js = self.context()
        try:
            source = self.rewrite(source)
        except quickjs.JSException as exc:
            return f'ninq could not read the script: {exc}'
        wrapper = '\n' * OFFSET + '(async () => {' + source + '\n})().then(() => { globalThis.__done = "ok" }, e => { globalThis.__done = "error"; globalThis.__error = String(e && e.message || e); globalThis.__stack = String(e && e.stack || "") })'
        try:
            js.eval(wrapper)
        except quickjs.JSException as exc:
            line = first_line(str(exc))
            return f"{str(exc).splitlines()[0]}" + (f'\n  at {name}:{line}' if line else '')
        while js.execute_pending_job(): pass
        done = js.get('__done')
        if done == 'ok': return None
        if done != 'error': return f'{name}: the script waits for something that never happens'
        line = first_line(js.get('__stack') or '')
        return js.get('__error') + (f'\n  at {name}:{line}' if line else '')

    # --- ui words outside a bench: a bench is kept but not shown ----------------------------------------------
    def do_ui_bench(self, r):
        self.bench = r['bench']
        return True

    def do_ui_selected(self, r):
        sel = getattr(self, 'ui_selection', None) or {}
        return sel if r.get('id') is None else sel.get(r['id'])

    # the bench's store, outside a bench: each slice has its initial value, and nothing dispatches
    def ui_slices(self):
        if not hasattr(self, 'slices'): self.slices, self.keys, self.effects = {}, {}, []
        return self.slices

    def do_ui_state(self, r):
        state = dict(getattr(self, 'ui_state', None) or {})
        for name, sl in self.ui_slices().items(): state.setdefault(name, sl.get('initial'))
        state.setdefault('nav', dict(NAV_INITIAL))
        return state

    def do_ui_slice(self, r):
        self.ui_slices()[r['name']] = r['slice']
        self.keys.update(r.get('keys') or {})
        return True

    def do_ui_keys(self, r):
        self.ui_slices()
        self.keys.update(r.get('keys') or {})
        return True

    def do_ui_select(self, r):
        self.ui_slices()
        if not hasattr(self, 'selectors'): self.selectors = []
        self.selectors.append({'name': r['name'], 'src': r['src']})
        return True

    def do_ui_producer(self, r):
        self.ui_slices()
        if not hasattr(self, 'producers'): self.producers = []
        self.producers.append(r['name'])
        return True

    def do_ui_tile_value(self, r):
        raise BinqError('s.tiles reads the tiles of a bench: it works in ninq ui')

    def do_ui_emit(self, r):
        raise BinqError('A producer emits into a bench: it runs in ninq ui')

    def do_ui_effect(self, r):
        self.ui_slices()
        if r['type'] not in self.effects: self.effects.append(r['type'])
        return True

    # --- ninq/fmt: bytes for the decoder, and the codecs Python has -----------------------------------------------
    FMT_MAX = 64 * 1024 * 1024

    def do_fmt_read(self, r):
        import base64, os
        path = resolve(r['path'], self.swaps)
        real = self.may_read(path)
        if not real.is_file(): raise BinqError(f"{r['path']} is not a file")
        size = real.stat().st_size
        start = int(r.get('from') or 0)
        n = size - start if r.get('size') is None else int(r['size'])
        if n > self.FMT_MAX: raise BinqError(f"{r['path']} is {size} bytes; ninq/fmt reads at most {self.FMT_MAX >> 20} MB at once", 'Read a part: src.file(path, { from, size }).')
        with open(real, 'rb') as f:
            f.seek(start)
            data = f.read(max(0, n))
        self.engine.files_read = getattr(self.engine, 'files_read', set()) | {str(real)}
        return {'b64': base64.b64encode(data).decode(), 'name': real.name, 'size': size, 'path': str(real), 'mtime': os.stat(real).st_mtime}

    def do_fmt_glob(self, r):
        # the files a pattern names (in a directory the script may read), sorted
        import glob as _glob
        pattern = str(resolve(r['pattern'], self.swaps))
        if not any(ch in pattern for ch in '*?['): raise BinqError(f"src.glob('{r['pattern']}'): the pattern has no * or ?", 'For one file, use src.file(path).')
        out = []
        for p in sorted(_glob.glob(pattern)):
            real = self.may_read(Path(p))
            if real.is_file(): out.append(str(real))
        if len(out) > 10000: raise BinqError(f"src.glob('{r['pattern']}') names {len(out)} files; the most is 10000")
        return out

    def do_fmt_codec(self, r):
        import base64, bz2, gzip, lzma, zlib
        data = base64.b64decode(r['b64'])
        codec, mode = r['codec'], r['mode']
        limit = self.FMT_MAX * 4
        try:
            if mode == 'decode':
                if codec in ('zlib', 'deflate', 'gzip'):
                    d = zlib.decompressobj({'zlib': 15, 'deflate': -15, 'gzip': 31}[codec])
                    out = d.decompress(data, limit)
                    if d.unconsumed_tail: raise BinqError(f'{codec}: more than {limit >> 20} MB when decompressed')
                    if r.get('stream'):
                        if not d.eof: raise BinqError(f'{codec}: the compressed data ends before its stream does')
                        return {'b64': base64.b64encode(out).decode(), 'used': len(data) - len(d.unused_data)}
                elif codec in ('lzma', 'xz'): out = lzma.decompress(data)
                elif codec == 'bz2': out = bz2.decompress(data)
                else: raise BinqError(f"No codec '{codec}'")
            else:
                if codec == 'zlib': out = zlib.compress(data)
                elif codec == 'deflate': c = zlib.compressobj(9, zlib.DEFLATED, -15); out = c.compress(data) + c.flush()
                elif codec == 'gzip': out = gzip.compress(data, mtime=0)
                elif codec == 'xz': out = lzma.compress(data)
                elif codec == 'lzma': out = lzma.compress(data, format=lzma.FORMAT_ALONE)
                elif codec == 'bz2': out = bz2.compress(data)
                else: raise BinqError(f"No codec '{codec}'")
        except (zlib.error, lzma.LZMAError, OSError, EOFError, ValueError) as exc:
            raise BinqError(f'{codec}: {exc}')
        return {'b64': base64.b64encode(out).decode()}

    def do_fmt_param(self, r):
        # declared (the bench shows a control), without making the script depend on it: decoding reads its value
        return NinqHost.do_param(self, r)

    def do_ui_doc(self, r):
        if not hasattr(self, 'docs') or self.docs is None: self.docs = {}
        self.docs.setdefault(r['what'], {})[r['name']] = r['doc']
        return True

    def do_ui_fixture(self, r):
        path = self.state / 'ui' / 'fixtures' / r['name']
        if any(ch in r['name'] for ch in '*?[') and path.parent.is_dir(): return str(path)      # a pattern, for src.glob()
        if not path.exists(): raise BinqError(f"No fixture '{r['name']}'", 'Fixtures are made by ninq ui --toy')
        return str(path)

    def do_ws(self, r):
        raise BinqError('workspace.* works in a bench (ninq ui), in eval()')

    do_wss = do_ws

    def do_apply_now(self, r):
        raise BinqError('apply() works in a bench (ninq ui), in eval(). In a script, report the change and run with --apply.')

    def do_eval_result(self, r):
        raise BinqError('eval results only exist in a bench')

    def do_param(self, r):
        # a choice like '13.51' stays text when the choices are text (binq would read it as a number)
        options = r.get('options') or {}
        if r['kind'] == 'choice':
            value = self.params.get(r['name'], options.get('value'))
            if isinstance(value, str) and value in options.get('choices', []):
                self.declared.append({'name': r['name'], 'kind': 'choice', **options})
                return value
        return super().do_param(r)

    # --- reports and kept answers ------------------------------------------------------------------------
    def do_report(self, r):
        if self.plan_only: return super().do_report(r)
        value = self.work_out(r)
        self.reports.append(value)
        self.out(json.dumps(value, indent=2, ensure_ascii=False))
        ev = self.evidence[-1]
        self.report_evidence.append({'report': len(self.reports), 'name': r.get('name'), 'basis': ev.basis,
                                     'assumes': dict(sorted(ev.assumptions.items())), 'unchecked': sorted(ev.unchecked),
                                     'files': sorted(Path(f).name for f in ev.files), 'volatile': ev.volatile})
        own = self.evidence[-1].unchecked
        for line in own: self.notes.append(f'Report {len(self.reports)} relies on {line}')
        for line in self.earlier:
            if line not in own: self.notes.append(f'Report {len(self.reports)} may rely on {line}')
        if r.get('keep'):
            if not r.get('name'): raise BinqError('report(x, {keep: true}) needs a name too.', "For example: {name: 'answers', keep: true}")
            self.kept[r['name']] = value
        return value

    def kept_file(self):
        return self.state / 'kept' / ((self.script.stem if self.script else 'script') + '.json')

    def do_fragment_extra(self, r):
        """A fragment's idioms and links, for the rest of this run."""
        from . import listing, project
        for i in r.get('idioms') or []:
            fn = (lambda id_: (lambda holes: self.call_live(id_, holes)))(i['fn']['id'])
            listing.IDIOMS.append((self.engine.pattern(i['pattern']), fn, r.get('name')))
        for l in r.get('links') or []:
            project.BY_NAME[l['name']] = l['arg']
        self.cache = None              # listings and links now depend on this script's fragments
        return True

    def do_types_declare(self, r):
        from .ctypes_c import TYPES
        TYPES.declare(r['c'])
        self.cache = None              # answers now depend on declarations the plans don't show; don't keep or reuse them
        return True

    def do_previous(self, r):
        path = self.kept_file()
        if not path.is_file(): return None
        return json.loads(path.read_text()).get(r['name'])

    def save_kept(self):
        if not self.kept or self.plan_only: return
        path = self.kept_file()
        path.parent.mkdir(parents=True, exist_ok=True)
        old = json.loads(path.read_text()) if path.is_file() else {}
        path.write_text(json.dumps({**old, **self.kept}, indent=2, ensure_ascii=False) + '\n')

    # --- asking a person -----------------------------------------------------------------------------------
    def ask_user(self, question, ident, choices):
        key = ident or question
        if key in self.answers:
            answer = self.answers[key]
        else:
            self.need('ask')
            import sys
            if not sys.stdin.isatty(): raise BinqError(f'The question {key!r} needs an answer, and nobody can type one here.', f'Use --answer {key}=...')
            options = f" [{'/'.join(choices)}]" if choices else ''
            answer = input(f'{question}{options} ').strip()
        if choices and answer not in choices: raise BinqError(f'{answer!r} is not one of {", ".join(choices)}')
        return answer

    # --- immediate modes -------------------------------------------------------------------------------------
    def do_edit_begin(self, r):
        from .actions import EditSession
        self.need('write-db')
        session = EditSession(self, r.get('actor') or self.actor, r.get('policy') or {}, r.get('record'))
        self.editing[session.id] = session
        return session.id

    def do_edit_apply(self, r):
        return self.editing[r['session']].apply(r['plan'])

    def do_edit_end(self, r):
        session = self.editing.pop(r['session'], None)
        if session: session.finish()
        return None

    def do_debug_start(self, r):
        from .debug import start
        self.need('debug')
        if self.plan_only: raise BinqError('Nothing runs while showing a plan.')
        d = start(self, r['target'], r.get('options') or {})
        self.debuggers[d.id] = d
        return d.id

    def do_debug(self, r):
        d = self.debuggers[r['id']]
        if r['what'] == 'stop':
            d.stop()
            self.debuggers.pop(r['id'], None)
            return None
        return d.step(r)
