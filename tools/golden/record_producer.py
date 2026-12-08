"""Record what the original's producers emit, for the port's producer test (REWB-005).

    .venv-golden/bin/python -I tools/golden/record_producer.py --state build/ninq-state --out golden

The state folder must be built already (tools/golden/prepare.sh). For each producer recorded here, a temporary
workspace is made from its preset, its feed is started with feeds/start, and the original's worker thread runs the
producer; once `running.<feed>` says it ended, the feed's items, the statuses and the history are written to
golden/producers/<preset>.json. The temporary workspace and its history are removed again, so the state folder is
as it was.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
ORIGINAL = REPO / 'imports' / 'epson-driver-2026-12-05'

# preset → the feed its producer fills. Only producers the browser can run are recorded: e-stream needs gdb.
PRODUCERS = {'j-state': 'events'}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--state', default=str(REPO / 'build' / 'ninq-state'))
    ap.add_argument('--out', default=str(REPO / 'golden'))
    args = ap.parse_args(argv)

    sys.path.insert(0, str(ORIGINAL / 'tools'))
    os.chdir(ORIGINAL)                                    # as record.py: the original resolves some paths from its root
    from ninqlib import demos, host, server

    state = Path(args.state).resolve()
    if not (state / 'workspaces').is_dir(): raise SystemExit(f'{state} is not built: run tools/golden/prepare.sh first')
    host.DEMOS.update({k: str(v) for k, v in demos.build(state).items()})
    config = {'state': str(state), 'allow': [], 'read': ['/usr/bin', '/usr/lib', '/lib', str(state)], 'write': [str(state / 'out')],
              'swaps': {}, 'toy': False, 'agent': 'mock', 'model': None, 'verbose': False, 'budget': None, 'watch': False}
    app = server.App(config)
    out = Path(args.out) / 'producers'
    out.mkdir(parents=True, exist_ok=True)

    for preset, feed in PRODUCERS.items():
        name = f'rec-producer-{preset}'
        folder = state / 'workspaces'
        for p in (folder / f'{name}.js', folder / '.history' / f'{name}.jsonl'): p.unlink(missing_ok=True)
        try:
            app.workspaces.create(name, preset=preset)
            app.run(name, force=True)
            app.dispatch(name, [{'type': 'feeds/start', 'name': feed}], by='person')
            statuses, t0 = [], time.time()
            while time.time() - t0 < 60:
                status = (app.state_now(name).get('running') or {}).get(feed)
                if not statuses or statuses[-1] != status: statuses.append(status)
                if status and status not in ('starting', 'running'): break
                time.sleep(0.02)
            items = app.state_now(name).get(feed) or []
            history = [{k: line.get(k) for k in ('kind', 'by', 'actions', 'changed')} for line in app.history(name).lines]
            rec = {'preset': preset, 'feed': feed, 'status': statuses[-1], 'statuses': statuses, 'count': len(items), 'items': items,
                   'history': history}
            (out / f'{preset}.json').write_text(json.dumps(rec, indent=1, default=str) + '\n')
            print(f'{preset}: {feed} {statuses[-1]}, {len(items)} items, {len(history)} history lines')
        finally:
            for p in (folder / f'{name}.js', folder / '.history' / f'{name}.jsonl'): p.unlink(missing_ok=True)
    return 0


if __name__ == '__main__':
    sys.exit(main())
