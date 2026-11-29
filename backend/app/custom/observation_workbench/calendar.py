import json
from datetime import date, timedelta
from functools import lru_cache
from time import monotonic

import polars as pl

from app.data_providers.base import ProviderRequestError
from app.services.fs_utils import atomic_write_text

_retry_after = {}


@lru_cache(maxsize=32)
def _read(path, version):
    value = json.loads(path.read_text(encoding='utf-8'))
    return (date.fromisoformat(value['start']), date.fromisoformat(value['end']), value['source'],
            frozenset(date.fromisoformat(day) for day in value['days']))


def cached(root):
    path = root / 'observation_sync' / 'exchange_calendar.json'
    try:
        stamp = path.stat()
        return _read(path, (stamp.st_mtime_ns, stamp.st_size))
    except (OSError, ValueError, KeyError, TypeError):
        return None


def merged(root, local_days, end):
    snapshot = cached(root)
    if snapshot is None:
        return sorted(set(local_days)), None
    start, stop, source, days = snapshot
    result = days.union(day for day in local_days if not start <= day <= stop)
    return sorted(result), source if start <= end <= stop else None


def refresh(root, provider, source, today):
    snapshot = cached(root)
    if snapshot and snapshot[1] >= today + timedelta(days=1):
        return
    fetch = getattr(provider, 'get_observation_calendar', None)
    if not callable(fetch):
        return
    key = (root, source)
    if _retry_after.get(key, 0) > monotonic():
        return
    _retry_after[key] = monotonic() + 3600
    start, end = today - timedelta(days=650), today + timedelta(days=4)
    try:
        days = fetch(start, end)
        if not days or not all(start <= day <= end for day in days):
            return
        path = root / 'observation_sync' / 'exchange_calendar.json'
        atomic_write_text(path, json.dumps({'start': str(start), 'end': str(end), 'source': source,
                                            'days': [str(day) for day in sorted(days)]}))
    except (OSError, ProviderRequestError, ValueError, pl.exceptions.PolarsError):
        return
