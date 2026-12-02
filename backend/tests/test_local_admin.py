import concurrent.futures
import os
import stat

import pytest
from fastapi.testclient import TestClient
from starlette.requests import Request

from app.services import local_admin

pytestmark = pytest.mark.skipif(os.name != 'posix', reason='POSIX credential storage')


def test_single_private_credential_under_concurrent_startup(tmp_path):
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        tokens = list(pool.map(local_admin.load_or_create, [tmp_path] * 8))
    assert len(set(tokens)) == 1
    path = tmp_path / 'user_data' / 'local-admin.token'
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    path.chmod(0o644)
    with pytest.raises(OSError):
        local_admin.load_or_create(tmp_path)


def test_local_admin_origin_gate(tmp_path):
    token = local_admin.load_or_create(tmp_path)

    def request(client='127.0.0.1', server='127.0.0.1', host=b'127.0.0.1:3018', extra=()):
        return Request({'type': 'http', 'client': (client, 12345), 'server': (server, 3018),
                        'headers': [(b'host', host), *extra]})

    assert local_admin.accepts(request(), token, token)
    for req in (request(client='192.168.0.2'), request(server='192.168.0.2'),
                request(host=b'127.0.0.1:3011'), request(host=b'example.invalid:3018'),
                request(extra=[(b'x-forwarded-for', b'127.0.0.1')]),
                request(extra=[(b'origin', b'http://example.invalid')])):
        assert not local_admin.accepts(req, token, token)
    assert not local_admin.accepts(request(), token, None)


def test_local_admin_passes_panel_auth_but_invalid_or_disabled_is_rejected(tmp_path, monkeypatch):
    from app.main import app, settings

    token = local_admin.load_or_create(tmp_path)
    monkeypatch.setattr(app.state, 'local_admin_token', token, raising=False)
    monkeypatch.setattr(settings, 'local_admin_enabled', True)
    local = TestClient(app, base_url='http://127.0.0.1:3018', client=('127.0.0.1', 50000))
    headers = {'Authorization': 'Bearer ' + token}
    assert local.get('/api/core/v1/catalog', headers=headers).status_code == 200
    # A standard scoped token has no access to the panel preferences route.
    assert local.get('/api/settings/preferences', headers=headers).status_code == 200
    response = local.get('/api/core/v1/catalog', headers={**headers, 'X-Forwarded-For': '127.0.0.1'})
    assert response.status_code == 401
    assert token not in response.text
    monkeypatch.setattr(settings, 'local_admin_enabled', False)
    assert local.get('/api/core/v1/catalog', headers=headers).status_code == 401
