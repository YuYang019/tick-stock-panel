"""Backfill missing HK cash currency from the exact, previously imported statement."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sqlite3
from collections import Counter, defaultdict
from contextlib import closing
from pathlib import Path

from app.services.trade_review_import import parse_statement


def backfill(database: Path, statement: bytes, backup: Path | None = None) -> dict[str, int]:
    source_hash = hashlib.sha256(statement).hexdigest()
    parsed = defaultdict(list)
    for _, row in parse_statement(statement):
        if row and row['side'] in {'buy', 'sell'} and row['symbol'].endswith('.HK'):
            parsed[row['fingerprint']].append(row)

    mode = 'rw' if backup is not None else 'ro'
    with closing(sqlite3.connect(database.resolve().as_uri() + f'?mode={mode}', uri=True, timeout=10)) as db:
        if backup is not None:
            # Undo data is a consistent SQLite copy, not a filesystem copy of a WAL database.
            fd = os.open(backup, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            os.close(fd)
            with closing(sqlite3.connect(backup)) as target:
                db.backup(target)
        with db:
            db.execute('BEGIN IMMEDIATE' if backup is not None else 'BEGIN')
            batches = db.execute('SELECT id FROM batch WHERE file_hash=?', (source_hash,)).fetchall()
            if len(batches) != 1:
                raise ValueError('Source must match exactly one imported batch')
            changes = []
            counts: Counter[str] = Counter()
            for entry_id, identity, fingerprint, payload in db.execute(
                'SELECT id, identity, fingerprint, data FROM entry WHERE batch_id=?', (batches[0][0],),
            ):
                old = json.loads(payload)
                if old['side'] not in {'buy', 'sell'} or not old['symbol'].endswith('.HK'):
                    continue
                candidates = parsed[fingerprint]
                if len(candidates) != 1:
                    counts['unverified'] += 1
                    continue
                source = candidates[0]
                fields = set(source) - {'cash_currency', 'name', 'operation'}
                if (source['cash_currency'] != 'CNY' or source['identity'] != identity
                        or any(old.get(key) != source[key] for key in fields)):
                    counts['unverified'] += 1
                    continue
                if old.get('cash_currency') == 'CNY':
                    counts['unchanged'] += 1
                elif old.get('cash_currency') is not None:
                    counts['unverified'] += 1
                else:
                    changes.append((json.dumps({**old, 'cash_currency': 'CNY'}, ensure_ascii=False), entry_id))
            if counts['unverified'] and backup is not None:
                raise ValueError('Some HK fills could not be verified; no ledger changes applied')
            if backup is not None:
                db.executemany('UPDATE entry SET data=? WHERE id=?', changes)
            return {key: counts[key] for key in ('unchanged', 'unverified')} | {
                'matched_missing': len(changes), 'updated': len(changes) if backup is not None else 0,
            }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('database', type=Path)
    parser.add_argument('statement', type=Path)
    parser.add_argument('--backup-and-apply', type=Path, metavar='NEW_BACKUP_PATH')
    args = parser.parse_args()
    try:
        print(json.dumps(backfill(args.database, args.statement.read_bytes(), args.backup_and_apply)))
    except (OSError, ValueError, sqlite3.Error) as exc:
        parser.exit(1, f'Backfill not completed: {type(exc).__name__}: {exc}\n')


if __name__ == '__main__':
    main()
