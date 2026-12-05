"""The annotation layer: what people and agents add on top of the facts.

One JSON file per binary (by SHA-256 and processor), kept apart from the
analysis so re-analysis never overwrites it. Every change records who made
it, why, how confident they were and which script made it. Changes written
together form one undo step. `text()` gives one line per change, sorted, so
the layer diffs cleanly in git.
"""
from __future__ import annotations

import json
import time
from pathlib import Path

CURRENT = None          # the Layers of the running host, used when binaries are opened

KINDS = {'rename', 'rename-value', 'comment', 'tag', 'type-fn', 'type-value', 'types', 'highlight', 'note', 'table', 'pin'}


def now():
    return time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())


class Layers:
    def __init__(self, folder):
        self.folder = Path(folder)
        self.open = {}

    def path_for(self, binary):
        f = binary.file
        return self.folder / f'{f.path.name}-{f.sha256[:16]}-{binary.arch}.json'

    def of(self, binary):
        path = self.path_for(binary)
        if path not in self.open:
            self.open[path] = Layer(path, {'path': str(binary.file.path), 'sha256': binary.file.sha256, 'arch': binary.arch})
        return self.open[path]


class Layer:
    def __init__(self, path, about):
        self.path = path
        if path.is_file():
            self.data = json.loads(path.read_text())
        else:
            self.data = {'binary': about, 'changes': [], 'steps': []}

    @property
    def changes(self):
        return self.data['changes']

    def save(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(self.data, indent=1, ensure_ascii=False) + '\n')

    def add(self, changes, script, label=None, step=None):
        """Write changes as one undo step (or add them to `step`, made earlier in the same run). Returns the step's id.
        A change the layer already has (the same thing at the same place, by the same author) is not written again."""
        same = lambda a, b: {k: v for k, v in a.items() if k not in ('id', 'step')} == {k: v for k, v in b.items() if k not in ('id', 'step')}
        changes = [c for c in changes if not any(same(c, x) for x in self.changes)]
        if not changes: return step
        known = next((s for s in self.data['steps'] if s['id'] == step), None) if step else None
        if known is None:
            step = f"{now()}-{len(self.data['steps']) + 1}"
            known = {'id': step, 'script': script, 'label': label, 'time': now(), 'count': 0}
            self.data['steps'].append(known)
        start = known['count']
        for i, c in enumerate(changes):
            self.changes.append({**c, 'id': f'{step}.{start + i + 1}', 'step': step})
        known['count'] += len(changes)
        self.save()
        return step

    def undo(self):
        if not self.data['steps']: return None
        step = self.data['steps'].pop()
        self.data['changes'] = [c for c in self.changes if c['step'] != step['id']]
        self.save()
        return step

    # --- what the analysis uses -----------------------------------------------------------------------------
    def latest(self, kind):
        out = {}
        for c in self.changes:
            if c['kind'] == kind: out[c.get('key')] = c
        return out

    def renames(self):
        """function address -> (new name, change)"""
        return {c['fn']: (c['name'], c) for c in self.changes if c['kind'] == 'rename' and c.get('fn') is not None}

    def value_names(self):
        """(function address, value text) -> name"""
        return {(c['fn'], c['expr']): c['name'] for c in self.changes if c['kind'] == 'rename-value'}

    def type_texts(self):
        return [c['c'] for c in self.changes if c['kind'] == 'types']

    def authors(self):
        return sorted({c.get('by') or '?' for c in self.changes})

    # --- for people and git ----------------------------------------------------------------------------------
    def text(self):
        b = self.data['binary']
        lines = [f"# ninq annotations  {Path(b['path']).name} ({b['arch']})  sha256={b['sha256'][:16]}"]
        rows = []
        for c in self.changes:
            where = c.get('at') if c.get('at') is not None else c.get('fn')
            what = c.get('name') or c.get('text') or c.get('type') or c.get('color') or (c.get('c') or '').strip().replace('\n', ' ')
            if c.get('expr'): what = f"{c['expr']} → {what}"
            extra = ' '.join(f'{k}={c[k]}' for k in ('by', 'confidence', 'basis') if c.get(k) is not None)
            rows.append((where or 0, c['kind'], f"{(hex(where) if isinstance(where, int) else '-'):>12}  {c['kind']:<13} {json.dumps(what, ensure_ascii=False)}  {extra}".rstrip()))
        lines += [r[2] for r in sorted(rows, key=lambda r: (r[0], r[1]))]
        return '\n'.join(lines) + '\n'


def apply_to(binary):
    """Use the layer's names and types when a binary is opened. Returns the layer, or None."""
    if CURRENT is None: return None
    layer = CURRENT.of(binary)
    if not layer.changes: return layer
    for address, (name, change) in layer.renames().items():
        old = binary.function_names.get(address)
        binary.function_names[address] = name
        binary.names[address] = name
        binary.by_name[name] = address
        binary.notes.setdefault('renamed', {})[address] = (old, name, change.get('by'))
    from .ctypes_c import TYPES
    for c in layer.type_texts():
        try: TYPES.declare(c)
        except Exception: pass                # a declaration that no longer parses is reported by `ninq layer`
    binary.notes['layer'] = layer
    return layer
