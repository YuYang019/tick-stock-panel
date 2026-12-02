"""Direct, single-origin HTTP transport. No proxies, redirects, or retries."""

import http.client
import json
import os
import re
import ssl
import stat
from pathlib import Path
from urllib.parse import urlencode, urlsplit

PREFIX = '/api/core/v1'
MAX_RESPONSE_BYTES = 32 * 1024 * 1024
DEFAULT_ORIGIN = 'http://127.0.0.1:3018'


def _local_admin_token():
    if os.name != 'posix':
        return ''
    override = os.environ.get('TSP_LOCAL_ADMIN_FILE')
    if override:
        path = Path(override).expanduser()
    else:
        cwd = Path.cwd()
        root = next((p for p in (cwd, *cwd.parents)
                     if (p / 'backend' / 'app' / 'main.py').is_file()
                     and (p / 'cli' / 'pyproject.toml').is_file()), None)
        if root is None:
            return ''
        data_dir = Path(os.environ.get('DATA_DIR') or 'data').expanduser()
        path = root / data_dir / 'user_data' / 'local-admin.token'
    try:
        with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), 'r', encoding='ascii') as file:
            info = os.fstat(file.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
                raise ValueError
            token = file.read(128).strip()
            if not re.fullmatch(r'tsp_local_[A-Za-z0-9_-]{43}', token):
                raise ValueError
            return token
    except FileNotFoundError:
        if not override:
            return ''
    except (OSError, ValueError):
        pass
    raise CliError(3, 'CONFIG', 'Local administrator credential file is unavailable or not private.')


class CliError(Exception):
    def __init__(self, exit_code, code, message, http_status=None):
        super().__init__(message)
        self.exit_code = exit_code
        self.detail = {'code': code, 'message': message}
        if http_status is not None:
            self.detail['http_status'] = http_status


def invalid_response(message):
    return CliError(6, 'INVALID_RESPONSE', message)


def _http_error(status):
    if 300 <= status < 400:
        return CliError(5, 'REDIRECT_BLOCKED', 'HTTP redirects are not followed.', status)
    code, message = {
        400: ('BAD_REQUEST', 'The API rejected the request.'),
        401: ('UNAUTHENTICATED', 'The API requires valid authentication.'),
        403: ('FORBIDDEN', 'The API denied access.'),
        404: ('NOT_FOUND', 'The API route or resource was not found.'),
        409: ('CONFLICT', 'The request conflicts with API state.'),
        422: ('BAD_REQUEST', 'The API rejected the request.'),
        429: ('RATE_LIMITED', 'The API rate limit was reached.'),
    }.get(status, ('HTTP_ERROR', 'The API returned an unsuccessful status.'))
    return CliError(5, code, message, status)


class Client:
    def __init__(self, base_url, token):
        try:
            url = urlsplit(base_url)
            port = url.port
            if (
                url.scheme not in ('http', 'https')
                or not url.hostname
                or re.search(r'[^a-zA-Z0-9.:-]', url.hostname)
                or any(c in base_url for c in '@?#\\')
                or any(c.isspace() or ord(c) < 32 or ord(c) == 127 for c in base_url)
                or url.path not in ('', '/')
                or port == 0
            ):
                raise ValueError
        except ValueError:
            raise CliError(3, 'CONFIG', 'Set TSP_BASE_URL to an explicit HTTP(S) origin without a path.') from None
        if token and not re.fullmatch(r'[A-Za-z0-9._~+/=-]+', token):
            raise CliError(3, 'CONFIG', 'TSP_TOKEN is not a valid bearer credential.')
        loopback = url.hostname in ('127.0.0.1', '::1')
        if token and url.scheme != 'https' and not loopback:
            raise CliError(3, 'CONFIG', 'Bearer authentication requires HTTPS or a numeric loopback address.')
        if token and token.startswith('tsp_local_') and not loopback:
            raise CliError(3, 'CONFIG', 'Local administrator credentials require a numeric loopback address.')
        if token is None and loopback and (port == 3018 or os.environ.get('TSP_LOCAL_ADMIN_FILE')):
            token = _local_admin_token()
        self.scheme, self.host, self.port = url.scheme, url.hostname, port
        self.token = token

    def request(self, path, query=None, body=None):
        target = PREFIX + path
        if query:
            try:
                target += '?' + urlencode(query)
            except UnicodeError:
                raise CliError(2, 'USAGE', 'Query arguments must be valid Unicode.') from None
        headers = {'Accept': 'application/json'}
        if self.token:
            headers['Authorization'] = 'Bearer ' + self.token
        if body is not None:
            headers['Content-Type'] = 'application/json'
            body = json.dumps(body, ensure_ascii=True).encode('ascii')
        method = 'GET' if body is None else 'POST'
        try:
            if self.scheme == 'https':
                context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
                context.load_default_certs()
                conn = http.client.HTTPSConnection(self.host, self.port, timeout=30, context=context)
            else:
                conn = http.client.HTTPConnection(self.host, self.port, timeout=30)
            try:
                conn.request(method, target, body=body, headers=headers)
                with conn.getresponse() as response:
                    if not 200 <= response.status < 300:
                        raise _http_error(response.status)
                    raw = response.read(MAX_RESPONSE_BYTES + 1)
            finally:
                conn.close()
        except TimeoutError:
            raise CliError(4, 'TIMEOUT', 'The HTTP request timed out.') from None
        except (OSError, http.client.HTTPException, ValueError):
            raise CliError(4, 'TRANSPORT', 'The HTTP connection failed. Check the API origin and TLS configuration.') from None
        if len(raw) > MAX_RESPONSE_BYTES:
            raise invalid_response('The JSON response exceeded the per-request size limit.')
        try:
            payload = json.loads(raw.decode('utf-8'), parse_constant=_reject_constant)
            # Validate the entire response, including metadata that JSONL would drop.
            encoded = json.dumps(payload, ensure_ascii=False, allow_nan=False).encode('utf-8')
            if self.token and self.token.encode('ascii') in encoded:
                raise ValueError
        except (ValueError, RecursionError):
            raise invalid_response('The API returned invalid or unsafe JSON.') from None
        return payload


def _reject_constant(_):
    raise ValueError
