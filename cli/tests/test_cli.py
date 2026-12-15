import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

CLI = Path(__file__).resolve().parents[1]
PREFIX = '/api/core/v1'
FAKE_TOKEN = '-'.join(('demo', 'credential', 'for', 'tests'))


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def respond(self):
        body = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        self.server.requests.append((self.command, self.path, self.headers.get('Authorization'), body))
        status, headers, result = self.server.reply(self.path)
        self.send_response(status)
        for key, value in headers.items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(result if isinstance(result, bytes) else json.dumps(result).encode())

    do_GET = do_POST = respond  # noqa: N815 - BaseHTTPRequestHandler uses these method names.


class CliTest(unittest.TestCase):
    def setUp(self):
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.server.requests = []
        self.server.reply = lambda _: (200, {}, {'items': [], 'next_cursor': None})
        thread = threading.Thread(target=self.server.serve_forever, kwargs={'poll_interval': 0.01})
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.url = f'http://127.0.0.1:{self.server.server_port}'

    def cli(self, *args, url=None, token=None, local_file=None):
        env = {'PATH': os.defpath, 'PYTHONPATH': str(CLI / 'src'), 'PYTHONDONTWRITEBYTECODE': '1'}
        if url != 'unset':
            env['TSP_BASE_URL'] = self.url if url is None else url
        if token is not None:
            env['TSP_TOKEN'] = token
        if local_file is not None:
            env['TSP_LOCAL_ADMIN_FILE'] = str(local_file)
        return subprocess.run(
            [sys.executable, '-m', 'tsp_cli', *args], env=env,
            capture_output=True, encoding='utf-8', timeout=5, check=False,
        )

    def success(self, result):
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stderr, '')
        return json.loads(result.stdout)

    def error(self, result, exit_code, code):
        self.assertEqual(result.returncode, exit_code, result.stderr)
        self.assertEqual(result.stdout, '')
        self.assertEqual(json.loads(result.stderr)['error']['code'], code)
        self.assertNotIn(FAKE_TOKEN, result.stderr)

    def test_get_routes_and_queries(self):
        cases = [
            (('catalog', 'list'), '/catalog', {}),
            (('schema', 'show', 'ledger.cycles'), '/schema/ledger.cycles', {}),
            (('snapshot', 'list', '--limit', '3'), '/snapshots', {'limit': '3'}),
            (('snapshot', 'show', '0' * 32), '/snapshots/' + '0' * 32, {}),
            (('ledger', 'summary', '--group-by', 'close_quarter', '--snapshot-id', 's+1'),
             '/ledger/summary', {'group_by': 'close_quarter', 'snapshot_id': 's+1'}),
            (('ledger', 'cycles', '--closed', 'false', '--snapshot-id', 's+1', '--limit', '2',
              '--cursor', 'a&b=/+'), '/ledger/cycles',
             {'closed': 'false', 'snapshot_id': 's+1', 'limit': '2', 'cursor': 'a&b=/+'}),
            (('ledger', 'performance', '--start', '2025-01-01', '--symbol', '600000.SH', '--outcome', 'loss'),
             '/ledger/performance', {'start': '2025-01-01', 'symbol': '600000.SH', 'outcome': 'loss'}),
            (('ledger', 'behaviors', '--snapshot-id', 'sample', '--compact'),
             '/ledger/behaviors', {'snapshot_id': 'sample', 'compact': 'true'}),
            (('ledger', 'executions', '--market', 'SZ', '--status', 'closed', '--limit', '2'),
             '/ledger/executions', {'market': 'SZ', 'status': 'closed', 'limit': '2'}),
            (('ledger', 'features', '--status', 'closed', '--limit', '2'),
             '/ledger/features', {'status': 'closed', 'limit': '2'}),
            (('ledger', 'equity', '--start', '2025-03-01', '--limit', '9'),
             '/ledger/equity', {'start': '2025-03-01', 'limit': '9'}),
            (('ledger', 'strategy-matches', '--strategy-id', 'volume_momentum', '--compact'),
             '/ledger/strategy-matches', {'strategy_id': 'volume_momentum', 'compact': 'true'}),
            (('ledger', 'fills'), '/ledger/fills', {}),
            (('market', 'align'), '/market/align', {}),
            (('quality', 'gaps'), '/quality/gaps', {}),
            (('instruments',), '/instruments', {}),
            (('bars', 'daily', '--symbol', 'DEMO', '--start', '2024-01-01'),
             '/bars/daily', {'symbol': 'DEMO', 'start': '2024-01-01'}),
            (('financial', 'history', '--symbol', '600000.SH', '--disclosed-before', '2025-04-01'),
             '/financial/history', {'symbol': '600000.SH', 'disclosed_before': '2025-04-01'}),
            (('industry', 'history', '--symbol', '600000.SH', '--end', '2025-04-01'),
             '/industry/history', {'symbol': '600000.SH', 'end': '2025-04-01'}),
        ]
        for args, path, query in cases:
            with self.subTest(args=args):
                self.assertEqual(self.success(self.cli(*args)), {'items': [], 'next_cursor': None})
                method, target, auth, body = self.server.requests[-1]
                parsed = urlsplit(target)
                self.assertEqual((method, parsed.path, auth, body), ('GET', PREFIX + path, None, b''))
                self.assertEqual(parse_qs(parsed.query), {key: [val] for key, val in query.items()})

    def test_snapshot_body_and_bearer(self):
        self.server.reply = lambda _: (201, {}, {'snapshot_id': 'demo'})
        result = self.cli('snapshot', 'create', '--start', '2024-01-01', '--account-id', 'demo',
                          token=FAKE_TOKEN)
        self.assertEqual(self.success(result), {'snapshot_id': 'demo'})
        method, path, auth, body = self.server.requests[-1]
        self.assertEqual((method, path, auth), ('POST', PREFIX + '/snapshots', f'Bearer {FAKE_TOKEN}'))
        self.assertEqual(json.loads(body), {'start': '2024-01-01', 'account_id': 'demo'})
        self.success(self.cli('snapshot', 'create'))
        self.assertEqual(json.loads(self.server.requests[-1][-1]), {})

    def test_jsonl_and_json_auto_pagination(self):
        def reply(path):
            second = parse_qs(urlsplit(path).query).get('cursor') == ['https://example.invalid/a?b=1']
            return 200, {}, {'items': [{'id': 2 if second else 1}],
                             'next_cursor': None if second else 'https://example.invalid/a?b=1'}

        self.server.reply = reply
        args = ('ledger', 'cycles', '--closed', '--snapshot-id', 'demo', '--limit', '1')
        page = self.success(self.cli(*args))
        self.assertIsNotNone(page['next_cursor'])
        self.assertEqual(len(self.server.requests), 1)
        result = self.cli('--format', 'jsonl', *args, '--all-pages')
        self.assertEqual((result.returncode, result.stdout, result.stderr),
                         (0, '{"id":1}\n{"id":2}\n', ''))
        query = parse_qs(urlsplit(self.server.requests[-1][1]).query)
        self.assertEqual(query, {'closed': ['true'], 'snapshot_id': ['demo'], 'limit': ['1'],
                                 'cursor': [page['next_cursor']]})
        self.assertEqual(self.success(self.cli(*args, '--all-pages')),
                         [page, {'items': [{'id': 2}], 'next_cursor': None}])

    def test_later_page_failure_leaves_only_prior_jsonl_records(self):
        def reply(path):
            if 'cursor=' in path:
                return 503, {}, {'detail': 'not available'}
            return 200, {}, {'items': [{'id': 1}], 'next_cursor': 'page2'}

        self.server.reply = reply
        result = self.cli('ledger', 'cycles', '--jsonl', '--all-pages')
        self.assertEqual((result.returncode, result.stdout), (5, '{"id":1}\n'))
        self.assertEqual(json.loads(result.stderr)['error']['code'], 'HTTP_ERROR')
        self.error(self.cli('ledger', 'cycles', '--all-pages'), 5, 'HTTP_ERROR')

    def test_malformed_unicode_cursor_is_an_invalid_response(self):
        self.server.reply = lambda _: (200, {}, b'{"items":[],"next_cursor":"\\ud800"}')
        self.error(self.cli('ledger', 'cycles', '--all-pages'), 6, 'INVALID_RESPONSE')
        self.assertEqual(len(self.server.requests), 1)

    def test_repeated_cursor_fails(self):
        self.server.reply = lambda _: (200, {}, {'items': [], 'next_cursor': 'repeat'})
        self.error(self.cli('ledger', 'cycles', '--all-pages'), 6, 'INVALID_RESPONSE')
        self.assertEqual(len(self.server.requests), 2)

    def test_usage_and_configuration_do_not_send_requests(self):
        self.error(self.cli('ledger', 'summary', '--group-by', FAKE_TOKEN), 2, 'USAGE')
        self.error(self.cli('schema', 'show', '..'), 2, 'USAGE')
        self.error(self.cli('ledger', 'cycles', '--limit', '0'), 2, 'USAGE')
        self.error(self.cli('catalog', 'list', url=''), 3, 'CONFIG')
        self.error(self.cli('catalog', 'list', url='https://user:pass@example.invalid'), 3, 'CONFIG')
        self.error(self.cli('catalog', 'list', url='http://example.invalid', token=FAKE_TOKEN), 3, 'CONFIG')
        self.error(self.cli('catalog', 'list', token='bad\r\nheader'), 3, 'CONFIG')
        self.assertEqual(self.server.requests, [])

    @unittest.skipUnless(os.name == 'posix', 'requires private POSIX file modes')
    def test_private_local_admin_file_and_explicit_override(self):
        local_token = '_'.join(('tsp', 'local', 'A' * 43))
        with tempfile.TemporaryDirectory() as root:
            file = Path(root) / 'local-admin.token'
            with os.fdopen(os.open(file, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as out:
                out.write(local_token)
            self.success(self.cli('catalog', 'list', local_file=file))
            self.assertTrue(self.server.requests[-1][2] == f'Bearer {local_token}')
            self.success(self.cli('catalog', 'list', local_file=file, token=FAKE_TOKEN))
            self.assertTrue(self.server.requests[-1][2] == f'Bearer {FAKE_TOKEN}')
            self.success(self.cli('catalog', 'list', local_file=file, token=''))
            self.assertIsNone(self.server.requests[-1][2])
            self.error(self.cli('catalog', 'list', url='https://example.invalid', token=local_token), 3, 'CONFIG')
            file.chmod(0o644)
            self.error(self.cli('catalog', 'list', local_file=file), 3, 'CONFIG')
            self.assertEqual(len(self.server.requests), 3)

    def test_redirects_never_send_another_request(self):
        for status, target in [(302, '/different-path'), (307, 'http://localhost:1/elsewhere')]:
            self.server.reply = lambda _, s=status, t=target: (s, {'Location': t}, {'token': FAKE_TOKEN})
            self.error(self.cli('snapshot', 'create', token=FAKE_TOKEN), 5, 'REDIRECT_BLOCKED')
        self.assertEqual(len(self.server.requests), 2)

    def test_http_error_has_stable_safe_diagnostic(self):
        self.server.reply = lambda _: (403, {}, {'detail': FAKE_TOKEN})
        result = self.cli('ledger', 'fills', token=FAKE_TOKEN)
        self.error(result, 5, 'FORBIDDEN')
        self.assertEqual(json.loads(result.stderr)['error']['http_status'], 403)

    def test_invalid_or_reflected_responses_are_not_printed(self):
        for body in (b'not json', b'{"value": NaN}', {'echo': FAKE_TOKEN}):
            with self.subTest(body=body):
                self.server.reply = lambda _, b=body: (200, {}, b)
                self.error(self.cli('catalog', 'list', token=FAKE_TOKEN), 6, 'INVALID_RESPONSE')
        self.server.reply = lambda _: (200, {}, {})
        self.error(self.cli('snapshot', 'create'), 6, 'INVALID_RESPONSE')

    def test_empty_jsonl(self):
        result = self.cli('instruments', '--jsonl')
        self.assertEqual((result.returncode, result.stdout, result.stderr), (0, '', ''))

    def test_help_needs_no_configuration(self):
        result = self.cli('ledger', 'cycles', '--help', url='unset')
        self.assertEqual((result.returncode, result.stderr), (0, ''))
        self.assertIn('--cursor', result.stdout)


if __name__ == '__main__':
    unittest.main()
