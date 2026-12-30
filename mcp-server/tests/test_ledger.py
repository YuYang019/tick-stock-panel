"""Exercise MCP's own argument parsing, including booleans and the sensitive scope boundary."""
import asyncio
import importlib
import json
import os
import unittest
from unittest.mock import patch

import httpx
from tsp_mcp_server import server


class LedgerTools(unittest.TestCase):
    def setUp(self):
        self.addCleanup(importlib.reload, server)

    def tools(self, scopes):
        server._client.close()
        with patch.dict(os.environ, TSP_SCOPES=scopes, TSP_TOKEN='tspmcp_test-only'):
            importlib.reload(server)
        return {tool.name for tool in asyncio.run(server.mcp.list_tools())}

    def test_separate_scopes(self):
        self.assertNotIn('get_trade_performance', self.tools('read:market'))
        ledger = self.tools('read:ledger')
        self.assertIn('get_trade_performance', ledger)
        self.assertNotIn('get_trade_executions', ledger)
        self.assertNotIn('get_ledger_equity', ledger)
        self.assertEqual(self.tools('read:equity'), {'get_ledger_catalog', 'get_ledger_equity'})
        self.assertEqual(self.tools('read:executions'), {'get_ledger_catalog', 'get_trade_executions'})

    def test_queries(self):
        self.tools('read:ledger,read:equity,read:executions')
        transport = httpx.MockTransport(lambda req: httpx.Response(200, json={
            'path': req.url.path, 'query': dict(req.url.params),
        }))
        with (
            httpx.Client(transport=transport, base_url='https://example.invalid') as client,
            patch.object(server, '_client', client),
        ):
            for name, path, params in [
                ('get_trade_performance', 'ledger/performance', {'symbol': '000001.SZ', 'outcome': 'loss', 'compact': True}),
                ('get_behavior_analysis', 'ledger/behaviors', {'snapshot_id': 'demo'}),
                ('get_ledger_summary', 'ledger/summary', {'group_by': 'account'}),
                ('get_trade_features', 'ledger/features', {'closed': True, 'limit': 2}),
                ('get_ledger_equity', 'ledger/equity', {'limit': 5, 'snapshot_id': 'demo'}),
                ('get_strategy_matches', 'ledger/strategy-matches', {'strategy_id': 'trend', 'compact': True}),
                ('get_trade_cycles', 'ledger/cycles', {'closed': False, 'limit': 2}),
                ('get_trade_fills', 'ledger/fills', {'cursor': 'next', 'limit': 3}),
                ('get_trade_executions', 'ledger/executions', {'limit': 1}),
                ('get_trade_market_context', 'market/align', {'limit': 2}),
            ]:
                result = asyncio.run(server.mcp.call_tool(name, params))
                self.assertFalse(result.is_error)
                body = json.loads(result.content[0].text)
                self.assertEqual(body['path'], '/api/core/v1/' + path)
                self.assertEqual(body['query'], dict(httpx.QueryParams(params)))
