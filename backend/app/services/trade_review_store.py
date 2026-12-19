"""Local, account-scoped ledger. Imports are serialized by SQLite, not a process-local lock."""

import hashlib
import json
import sqlite3
from collections import defaultdict
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4

from app.services.trade_review_import import digest, now_utc, parse_statement

SCHEMA = """
CREATE TABLE IF NOT EXISTS account (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, dates_confirmed INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS opening_cash (
    account_id TEXT PRIMARY KEY REFERENCES account(id), first_day TEXT NOT NULL, amount TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS equity_mark (
    account_id TEXT NOT NULL REFERENCES account(id), day TEXT NOT NULL, equity TEXT NOT NULL,
    PRIMARY KEY(account_id, day)
);
CREATE TABLE IF NOT EXISTS batch (
    id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES account(id),
    filename TEXT NOT NULL, created_at TEXT NOT NULL, count INTEGER NOT NULL,
    start TEXT, end TEXT, file_hash TEXT NOT NULL, result TEXT NOT NULL,
    UNIQUE(account_id, file_hash)
);
CREATE TABLE IF NOT EXISTS entry (
    id INTEGER PRIMARY KEY, account_id TEXT NOT NULL REFERENCES account(id),
    batch_id TEXT NOT NULL REFERENCES batch(id), day TEXT NOT NULL, symbol TEXT NOT NULL,
    identity TEXT, fingerprint TEXT NOT NULL, data TEXT NOT NULL,
    UNIQUE(account_id, identity)
);
CREATE TABLE IF NOT EXISTS import_receipt (
    batch_id TEXT NOT NULL REFERENCES batch(id), line INTEGER NOT NULL,
    PRIMARY KEY(batch_id, line)
);
CREATE TABLE IF NOT EXISTS statement_original (
    file_hash TEXT PRIMARY KEY, content BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS entry_account_day ON entry(account_id, day);
CREATE INDEX IF NOT EXISTS entry_account_fingerprint ON entry(account_id, fingerprint);
"""


class LedgerNotFoundError(ValueError):
    pass


class StalePreviewError(ValueError):
    pass


CORE_FIELDS = ('date', 'settlement_date', 'symbol', 'side', 'qty', 'price', 'fees', 'net', 'balance')


def _same_sparse_entry(existing, incoming):
    if any(existing.get(k) != incoming.get(k) for k in CORE_FIELDS):
        return False
    ex_trade_date, in_trade_date = existing.get('reported_trade_date'), incoming.get('reported_trade_date')
    if ex_trade_date != in_trade_date and not (
        (ex_trade_date is None and in_trade_date == existing.get('date'))
        or (in_trade_date is None and ex_trade_date == incoming.get('date'))
    ):
        return False
    ex_time, in_time = existing.get('time', ''), incoming.get('time', '')
    return ex_time == in_time or not ex_time or not in_time


def _account(row):
    result = dict(row)
    result.pop('dates_confirmed', None)
    return result


class Ledger:
    def __init__(self, data_dir: Path):
        self.path = data_dir / 'trade_review.sqlite3'

    @contextmanager
    def connection(self, write=False):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.touch(mode=0o600, exist_ok=True)
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        try:
            db.execute('PRAGMA foreign_keys=ON')
            if db.execute('PRAGMA journal_mode').fetchone()[0] != 'wal':
                db.execute('PRAGMA journal_mode=WAL')
            db.executescript(SCHEMA)
            db.execute('BEGIN IMMEDIATE' if write else 'BEGIN')
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()

    def accounts(self):
        with self.connection() as db:
            return [_account(row) for row in db.execute('''
                SELECT a.*, min(e.day) AS start, max(e.day) AS end, c.amount AS opening_cash,
                       c.first_day AS opening_day
                FROM account a LEFT JOIN entry e ON a.id=e.account_id
                LEFT JOIN opening_cash c ON a.id=c.account_id GROUP BY a.id ORDER BY a.rowid
            ''')]

    def create_account(self, name):
        aid = uuid4().hex
        with self.connection(write=True) as db:
            db.execute('INSERT INTO account (id, name, dates_confirmed) VALUES (?, ?, 0)', (aid, name))
        return dict(id=aid, name=name, start=None, end=None)

    def update_account(self, aid, *, name):
        with self.connection(write=True) as db:
            result = db.execute('UPDATE account SET name=? WHERE id=? RETURNING id, name', (name, aid)).fetchone()
            if not result:
                raise LedgerNotFoundError('账户不存在')
            return _account(result)

    def set_opening_cash(self, aid, amount):
        with self.connection(write=True) as db:
            if not db.execute('SELECT 1 FROM account WHERE id=?', (aid,)).fetchone():
                raise LedgerNotFoundError('账户不存在')
            if amount is None:
                db.execute('DELETE FROM opening_cash WHERE account_id=?', (aid,))
                return
            first = db.execute('SELECT min(day) FROM entry WHERE account_id=?', (aid,)).fetchone()[0]
            if first is None:
                raise ValueError('请先导入交割单')
            db.execute("""
                INSERT INTO opening_cash(account_id, first_day, amount) VALUES (?, ?, ?)
                ON CONFLICT(account_id) DO UPDATE SET first_day=excluded.first_day, amount=excluded.amount
            """, (aid, first, str(amount)))

    def set_equity_marks(self, aid, marks):
        if len({m.date for m in marks}) != len(marks):
            raise ValueError('同一日期只能提供一个总资产值')
        with self.connection(write=True) as db:
            if not db.execute('SELECT 1 FROM account WHERE id=?', (aid,)).fetchone():
                raise LedgerNotFoundError('账户不存在')
            first = db.execute('SELECT min(day) FROM entry WHERE account_id=?', (aid,)).fetchone()[0]
            if any(m.equity is not None and (first is None or m.date.isoformat() < first) for m in marks):
                raise ValueError('补录日期不能早于账户首条流水')
            db.executemany("""
                INSERT INTO equity_mark(account_id, day, equity) VALUES (?, ?, ?)
                ON CONFLICT(account_id, day) DO UPDATE SET equity=excluded.equity
            """, [(aid, m.date.isoformat(), str(m.equity)) for m in marks if m.equity is not None])
            db.executemany('DELETE FROM equity_mark WHERE account_id=? AND day=?',
                           [(aid, m.date.isoformat()) for m in marks if m.equity is None])

    def batches(self):
        with self.connection() as db:
            return [dict(r) for r in db.execute('''
                SELECT id, account_id, filename, created_at, count, start, end FROM batch ORDER BY rowid DESC
            ''')]

    def ingest(self, aid, filename, content, *, commit=False, confirmed_lines=frozenset(), preview_token=None):
        rows = parse_statement(content)
        file_hash = hashlib.sha256(content).hexdigest()
        metadata = dict(
            format_label="券商制表符交割单",
            has_unverified_trade_dates=any(row and row["side"] in {"buy", "sell"} and not row["reported_trade_date"]
                                           for _, row in rows),
        )
        with self.connection(write=commit) as db:
            identify = aid is None
            if identify:
                matches = db.execute("SELECT DISTINCT account_id FROM batch WHERE file_hash=? LIMIT 2",
                                     (file_hash,)).fetchall()
                if len(matches) != 1:
                    return dict(account_id=None, preview=None, **metadata)
                aid = matches[0]["account_id"]
            if not db.execute('SELECT 1 FROM account WHERE id=?', (aid,)).fetchone():
                raise LedgerNotFoundError('账户不存在')
            prior = db.execute('SELECT id FROM batch WHERE account_id=? AND file_hash=?', (aid, file_hash)).fetchone()
            received = {r['line'] for r in db.execute('SELECT line FROM import_receipt WHERE batch_id=?', (prior['id'],))} if prior else set()
            records = [row for _, row in rows if row]
            first = min((r['date'] for r in records), default=None)
            last = max((r['date'] for r in records), default=None)
            # Only dates in the incoming export can share a source identity or overlap.
            prior_rows = db.execute('''SELECT identity, fingerprint, day, symbol, data FROM entry
                WHERE account_id=? AND day BETWEEN ? AND ?''', (aid, first, last)).fetchall()
            identities = {r['identity']: r['fingerprint'] for r in prior_rows if r['identity']}
            fingerprints = {r['fingerprint'] for r in prior_rows}
            prior_by_identity = {}
            prior_by_slot = defaultdict(list)
            slots = defaultdict(set)
            for r in prior_rows:
                data = json.loads(r['data'])
                slots[(r['day'], r['symbol'], data['side'])].add(r['identity'])
                prior_by_slot[(r['day'], r['symbol'], data['side'])].append(data)
                if r['identity']:
                    prior_by_identity[r['identity']] = data
            incoming = defaultdict(set)
            for row in records:
                if row['identity']:
                    incoming[row['identity']].add(row['fingerprint'])
            candidates, safe, duplicate_count, uncertain = {}, [], 0, []
            for line, row in rows:
                if line in received:
                    duplicate_count += 1
                    continue
                if not row:
                    uncertain.append(line)
                    continue
                identity, fp = row['identity'], row['fingerprint']
                slot = (row['date'], row['symbol'], row['side'])
                if identity and len(incoming[identity]) > 1:
                    uncertain.append(line)
                elif identity and identity in identities:
                    if identities[identity] == fp or (
                        identity in prior_by_identity and _same_sparse_entry(prior_by_identity[identity], row)
                    ):
                        duplicate_count += 1
                    else:
                        uncertain.append(line)
                elif (
                    not identity
                    and (
                        fp in fingerprints
                        or any(_same_sparse_entry(p, row) for p in prior_by_slot.get(slot, ()))
                        or (slot in slots and row['side'] in {'buy', 'sell'})
                    )
                ) or (identity and None in slots.get(slot, ())):
                    candidates[line] = row
                else:
                    safe.append((line, row))
                    fingerprints.add(fp)
                    if identity:
                        identities[identity] = fp
            token = digest([aid, file_hash, [line for line, _ in safe], duplicate_count, uncertain, list(candidates)])
            if confirmed_lines and confirmed_lines <= received:
                confirmed_lines = frozenset()
            if confirmed_lines and (token != preview_token or not confirmed_lines <= candidates.keys()):
                raise StalePreviewError('预览已变更，请重新预览后确认')
            # Keep the broker's original physical sequence for same-day ordering.
            accepted = sorted(safe + [(line, candidates[line]) for line in confirmed_lines])
            pending = sorted(set(candidates) - confirmed_lines | set(uncertain))
            warnings = []
            if pending:
                warnings.append('待确认行未入账；无可靠成交标识的重叠需先确认，身份冲突或无效行需修正源文件。')
            result = dict(count=len(rows), buy_sell_count=sum(r['side'] in {'buy', 'sell'} for r in records),
                          new_count=len(accepted), duplicate_count=duplicate_count, uncertain_count=len(pending),
                          start=first, end=last, warnings=warnings, uncertain_lines=pending,
                          confirmable_lines=sorted(set(candidates) - confirmed_lines), preview_token=token, **metadata)
            if commit and (accepted or prior):
                db.execute('INSERT OR IGNORE INTO statement_original VALUES (?, ?)', (file_hash, content))
                bid = prior['id'] if prior else uuid4().hex
                result['batch_id'] = bid
                if accepted:
                    begin = min(r['date'] for _, r in accepted)
                    finish = max(r['date'] for _, r in accepted)
                    if prior:
                        db.execute('''UPDATE batch SET count=count+?, start=min(start,?), end=max(end,?), result=?
                            WHERE id=?''', (len(accepted), begin, finish, json.dumps(result, ensure_ascii=False), bid))
                    else:
                        db.execute('INSERT INTO batch VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', (
                            bid, aid, filename, now_utc(), len(accepted), begin, finish,
                            file_hash, json.dumps(result, ensure_ascii=False),
                        ))
                    db.executemany('''INSERT INTO entry(account_id,batch_id,day,symbol,identity,fingerprint,data)
                        VALUES (?,?,?,?,?,?,?)''', [
                        (aid, bid, r['date'], r['symbol'], r['identity'], r['fingerprint'], json.dumps(r, ensure_ascii=False))
                        for _, r in accepted
                    ])
                    db.executemany('INSERT INTO import_receipt VALUES (?, ?)', [(bid, line) for line, _ in accepted])
            return dict(account_id=aid, preview=result, **metadata) if identify else result

    def snapshot(self, account_id=None, batch_id=None, *, batch_ids=()):
        with self.connection() as db:
            batch = None
            if batch_id:
                batch = db.execute('SELECT * FROM batch WHERE id=?', (batch_id,)).fetchone()
                if not batch or (account_id and account_id != batch['account_id']):
                    raise LedgerNotFoundError('导入批次不存在')
                account_id = batch['account_id']
            group_accounts = set()
            if batch_ids:
                placeholders = ",".join("?" for _ in batch_ids)
                picks = db.execute(f"SELECT account_id, start FROM batch WHERE id IN ({placeholders})", batch_ids).fetchall()
                if len(picks) != len(batch_ids) or any(account_id and account_id != b["account_id"] for b in picks):
                    raise LedgerNotFoundError("导入批次不存在")
                group_accounts = {b["account_id"] for b in picks}
                batch = {"start": min((b["start"] for b in picks if b["start"]), default=None)}
            accounts = {r['id']: _account(r) for r in db.execute('SELECT * FROM account')}
            # An older read-only ledger may not yet have the optional opening cash table.
            if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='opening_cash'").fetchone():
                for item in db.execute('SELECT account_id, first_day, amount FROM opening_cash'):
                    accounts[item['account_id']].update(opening_day=item['first_day'], opening_cash=item['amount'])
            if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='equity_mark'").fetchone():
                for item in db.execute('SELECT account_id, day, equity FROM equity_mark'):
                    accounts[item['account_id']].setdefault('marks', {})[item['day']] = item['equity']
            if account_id and account_id not in accounts:
                raise LedgerNotFoundError('账户不存在')
            query = 'SELECT id, account_id, batch_id, data FROM entry'
            selected_accounts = {account_id} if account_id else group_accounts
            if selected_accounts:
                placeholders = ",".join("?" for _ in selected_accounts)
                cursor = db.execute(query + f" WHERE account_id IN ({placeholders}) ORDER BY id", tuple(selected_accounts))
            else:
                cursor = db.execute(query + " ORDER BY id")
            rows = [dict(json.loads(r['data']), id=str(r['id']), account_id=r['account_id'], batch_id=r['batch_id'])
                    for r in cursor]
        return accounts, rows, dict(batch) if batch else None


def safe_filename(name):
    return ''.join(c for c in name.replace('\\', '/').rsplit('/', 1)[-1] if c.isprintable())[:180] or 'statement.tsv'
