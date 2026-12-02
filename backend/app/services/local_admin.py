"""Persistent administrator authentication for the local panel."""

import hmac
import os
import re
import secrets
import stat
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

from starlette.requests import Request

PREFIX = 'tsp_local_'
TOKEN_PATTERN = re.compile(r'tsp_local_[A-Za-z0-9_-]{43}')
LOOPBACK = frozenset({'127.0.0.1', '::1'})
FORWARDING_HEADERS = ('forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip')


def _read_token(path: Path) -> str:
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), 'r', encoding='ascii') as file:
        metadata = os.fstat(file.fileno())
        if not stat.S_ISREG(metadata.st_mode) or metadata.st_uid != os.getuid() or metadata.st_mode & 0o077:
            raise OSError('Local administrator file must be private and owned by the server user')
        token = file.read(128).strip()
        if not TOKEN_PATTERN.fullmatch(token):
            raise ValueError('Invalid local administrator file')
        return token


def load_or_create(data_dir: Path) -> str:
    if os.name != 'posix':
        raise OSError('Local administrator file requires POSIX ownership and permission checks')
    path = data_dir / 'user_data' / 'local-admin.token'
    try:
        return _read_token(path)
    except FileNotFoundError:
        pass
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    token = PREFIX + secrets.token_urlsafe(32)
    with tempfile.NamedTemporaryFile(mode='w', encoding='ascii', dir=path.parent) as file:
        file.write(token + '\n')
        file.flush()
        try:
            os.link(file.name, path)
        except FileExistsError:
            return _read_token(path)
    return token


def accepts(request: Request, supplied: str, expected: str | None) -> bool:
    if not expected or not TOKEN_PATTERN.fullmatch(supplied):
        return False
    if not request.client or request.client.host not in LOOPBACK:
        return False
    if any(header in request.headers for header in FORWARDING_HEADERS):
        return False
    try:
        origin = urlsplit('//' + request.headers.get('host', ''))
        if origin.hostname not in LOOPBACK or origin.username or origin.path or origin.query or origin.fragment:
            return False
        port = origin.port
    except ValueError:
        return False
    server = request.scope.get('server')
    if not server or server[0] not in LOOPBACK or port != server[1]:
        return False
    if 'origin' in request.headers or 'sec-fetch-site' in request.headers:
        return False
    return hmac.compare_digest(expected, supplied)
