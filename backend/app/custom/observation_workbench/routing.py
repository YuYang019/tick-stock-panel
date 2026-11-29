import hashlib
import sqlite3
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Route:
    target: str
    active: str | None
    legacy: str | None
    revision: int


def database(root):
    return Path(root).resolve() / 'observation_sync' / 'status.sqlite'


def routes(root):
    path = database(root)
    if not path.exists():
        return {}
    with closing(sqlite3.connect(f'{path.as_uri()}?mode=ro', uri=True)) as db:
        if not db.execute("SELECT 1 FROM sqlite_master WHERE name='dataset_routes'").fetchone():
            return {}
        return {key: Route('', active, legacy, 0) for key, active, legacy in db.execute('SELECT key,active,legacy FROM dataset_routes')}


def store(db, key, active, legacy):
    db.execute('CREATE TABLE IF NOT EXISTS dataset_routes (key TEXT PRIMARY KEY, active TEXT, legacy TEXT)')
    db.execute('INSERT OR IGNORE INTO dataset_routes(key, active, legacy) VALUES (?,?,?)', (key, active, legacy))


def file(root, key, provider, legacy):
    folder = Path(root) / 'observation_daily'
    if provider and provider != legacy:
        folder = folder / 'sources' / hashlib.sha256(provider.encode()).hexdigest()
    return folder / f'{key}.parquet'
