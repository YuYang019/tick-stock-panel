"""Run a small TSP research workflow against synthetic loopback HTTP responses."""

import argparse
import json
import os
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import parse_qs, urlsplit

PREFIX = '/api/core/v1'
SNAPSHOT = 'synthetic-v1'
SCHEMA = {'dataset': 'ledger.cycles', 'version': 1, 'fields': [
    {'name': 'cycle_id', 'type': 'string'}, {'name': 'end', 'type': 'date'},
    {'name': 'net_outcome', 'type': 'string|null'},
    {'name': 'unit_capital_return', 'type': 'number|null'},
]}
CYCLES = [
    {'cycle_id': 'demo-1', 'end': '2024-02-12', 'net_outcome': 'win', 'unit_capital_return': 0.05},
    {'cycle_id': 'demo-2', 'end': '2024-03-15', 'net_outcome': 'loss', 'unit_capital_return': -0.03},
]


class SyntheticAPI(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def send_json(self, status, payload):
        body = json.dumps(payload).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        filters = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if (self.path == PREFIX + '/snapshots' and filters.get('account_id') == 'demo'
                and self.headers.get('Authorization') is None):
            self.send_json(201, {'snapshot_id': SNAPSHOT})
        else:
            self.send_json(400, {'error': 'unexpected synthetic snapshot request'})

    def do_GET(self):
        url = urlsplit(self.path)
        path = url.path.removeprefix(PREFIX)
        query = parse_qs(url.query)
        if self.headers.get('Authorization') is not None:
            self.send_json(400, {'error': 'this example must run anonymously'})
        elif path == '/catalog':
            self.send_json(200, {'version': 1, 'datasets': [SCHEMA,
                {'dataset': 'ledger.summary'}, {'dataset': 'bars.daily'}, {'dataset': 'quality.gaps'},
            ]})
        elif path == '/schema/ledger.cycles':
            self.send_json(200, SCHEMA)
        elif query.get('snapshot_id') != [SNAPSHOT]:
            self.send_json(400, {'error': 'expected the synthetic snapshot'})
        elif path == '/quality/gaps':
            self.send_json(200, {'rows': [{'asset_type': 'stock', 'date': '2024-03-14',
                'kind': 'missing', 'reason': '合成日线缺口', 'symbols': ['DEMO'], 'symbol_count': 1,
            }], 'snapshot_id': SNAPSHOT, 'next_cursor': None, 'coverage': {'rows': 1}})
        elif path == '/ledger/summary' and query.get('group_by') == ['close_quarter']:
            self.send_json(200, {'rows': [{'group': '2024-Q1', 'currency': 'CNY', 'date_basis': 'trade_date',
                'cycles': 2, 'realized_cycles': 2, 'realized_pnl': 200, 'net_win_cycles': 1,
                'net_loss_cycles': 1, 'net_flat_cycles': 0, 'avg_net_win': 500, 'avg_net_loss': -300,
            }], 'snapshot_id': SNAPSHOT, 'group_by': 'close_quarter', 'coverage': {'rows': 2}})
        elif path == '/ledger/cycles' and query.get('closed') == ['true']:
            limit = max(1, int(query.get('limit', ['20'])[0]))
            start = 1 if query.get('cursor') == ['page+2'] else 0
            self.send_json(200, {'rows': CYCLES[start:start + limit], 'snapshot_id': SNAPSHOT,
                'next_cursor': 'page+2' if start + limit < len(CYCLES) else None, 'coverage': {'rows': 2}})
        else:
            self.send_json(404, {'error': 'unknown synthetic route'})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--serve', type=int, metavar='PORT', help='Serve the synthetic fixture on loopback.')
    args = parser.parse_args()
    with ThreadingHTTPServer(('127.0.0.1', args.serve or 0), SyntheticAPI) as server:
        if args.serve is not None:
            print(f'http://127.0.0.1:{server.server_port}', flush=True)
            server.serve_forever()
            return
        thread = Thread(target=server.serve_forever, kwargs={'poll_interval': 0.05})
        thread.start()
        try:
            # Use a fresh environment; never inherit any TSP settings or credentials.
            env = {'PATH': os.environ.get('PATH', os.defpath),
                   'PYTHONPATH': str(Path(__file__).resolve().parents[2] / 'cli' / 'src'),
                   'TSP_BASE_URL': f'http://127.0.0.1:{server.server_port}'}

            def tsp(*args):
                result = subprocess.run([sys.executable, '-m', 'tsp_cli', *args], env=env,
                                        check=True, stdout=subprocess.PIPE, encoding='utf-8', timeout=10)
                return result.stdout

            catalog = json.loads(tsp('catalog', 'list'))
            dataset = catalog['datasets'][0]['dataset']
            schema = json.loads(tsp('schema', 'show', dataset))
            snap = json.loads(tsp('snapshot', 'create', '--start', '2024-01-01',
                                  '--end', '2024-03-31', '--account-id', 'demo'))
            snapshot = ('--snapshot-id', snap['snapshot_id'])
            gaps = json.loads(tsp('quality', 'gaps', *snapshot))
            summary = json.loads(tsp('ledger', 'summary', *snapshot, '--group-by', 'close_quarter'))
            lines = tsp('ledger', 'cycles', *snapshot, '--closed', '--limit', '1', '--all-pages', '--jsonl')
            print(json.dumps({'catalog': catalog, 'schema': schema, **snap, 'gaps': gaps,
                              'summary': summary, 'cycles': [json.loads(line) for line in lines.splitlines()]},
                             indent=2))
        finally:
            server.shutdown()
            thread.join()


if __name__ == '__main__':
    main()
