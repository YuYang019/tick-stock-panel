"""Immutable personal revisions. Never replace a live SQLite file or execute downloaded code."""

import io
import json
import re
import sqlite3
import zipfile
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory

import polars as pl

from app.services import preferences, watchlist
from app.services.cloud_archive import commit, encode, latest, market, read, write
from app.services.trade_review_store import Ledger, safe_filename

PREFS = {
    "watchlist_columns",
    "watchlist_groups_in_nav",
    "stock_preview_daily_bars",
    "stock_preview_periods",
    "stock_info_bar_layout",
    "chart_indicators",
    "index_intraday_equal_weight_enabled",
}
PREFIX = "sync/commits/"


def merge(base, local, remote, decisions=None):
    """Missing keys are deletions only when present in the common ancestor."""
    decisions = decisions or {}
    result, conflicts = {}, {}
    absent = object()
    for key in sorted(base.keys() | local.keys() | remote.keys()):
        a, b, c = (x.get(key, absent) for x in (base, local, remote))
        if b == c or c == a:
            value = b
        elif b == a or (key.startswith("file/") and a is absent):
            value = c
        elif key.startswith("watch/") and isinstance(b, dict) and isinstance(c, dict):
            old = {} if a is absent else a
            left, right = dict(b), dict(c)
            initial = set(old.get("group_ids", []))
            lhs, rhs = set(b["group_ids"]), set(c["group_ids"])
            left["group_ids"] = right["group_ids"] = sorted((lhs & rhs) | ((lhs | rhs) - initial))
            left["added_at"] = right["added_at"] = min(b["added_at"], c["added_at"])
            value, nested = merge(old, left, right)
            if nested:
                conflicts[key] = True
        else:
            conflicts[key] = True
            value = c
        if key in conflicts:
            token = market.digest(
                encode([key, key in local, local.get(key), key in remote, remote.get(key)])
            )
            choice = decisions.get(token)
            if choice in ("local", "remote"):
                value = b if choice == "local" else c
                del conflicts[key]
            else:
                conflicts[key] = token
        if value is not absent:
            result[key] = value
    return result, conflicts


def _read_personal(root, state):
    items = {"watch/" + row["symbol"]: row for row in watchlist._read_entries().to_dicts()}
    items.update({"group/" + g["id"]: g for g in watchlist._read_groups()})
    items.update({"pref/" + k: v for k, v in preferences.load().items() if k in PREFS})
    items.update({"weekly/" + k: v for k, v in read(state / "weekly.json", {}).items()})
    with Ledger(root).connection() as db:
        for row in db.execute("SELECT id, name FROM account"):
            items["account/" + row["id"]] = row["name"]
        for row in db.execute("SELECT account_id, amount FROM opening_cash"):
            items["cash/" + row["account_id"]] = row["amount"]
        for row in db.execute("SELECT * FROM equity_mark"):
            items["equity/" + row["account_id"] + "/" + row["day"]] = row["equity"]
        for row in db.execute("SELECT account_id, filename, file_hash FROM batch"):
            items["file/" + row["account_id"] + "/" + row["file_hash"]] = row["filename"]
    return items


def _upload_files(store, root, items, remote):
    with Ledger(root).connection() as db:
        todo = {k.rsplit("/", 1)[1] for k in items if k.startswith("file/") and k not in remote}
        payloads = {
            h: db.execute(
                "SELECT content FROM statement_original WHERE file_hash=?", (h,)
            ).fetchone()
            for h in todo
        }
    for sha, row in payloads.items():
        if not row:
            raise ValueError("交割单原件缺失，请在实盘复盘重新导入")
        commit(store, f"statements/{sha}.tsv", market.checked(row[0], sha))


def _register_legacy(store, remote):
    for index in sorted(k for k in store.keys("v1/") if k.endswith(".json")):
        doc = json.loads(store.get(index))
        for row in doc.get("files", []):
            name, sha = row["account"], row["sha256"]
            path = row["object_key"].removeprefix("private-ledger/")
            if (
                not name
                or not path.startswith("v1/")
                or ".." in path
                or not market.SHA.fullmatch(sha)
            ):
                raise ValueError("旧交割单清单不完整")
            aid = market.digest(encode(["legacy", name]))[:32]
            data = market.checked(store.get(path), sha)
            if len(data) != row["bytes"]:
                raise ValueError("交割单大小异常")
            remote["account/" + aid] = name
            remote[f"file/{aid}/{sha}"] = safe_filename(row["filename"])
            remote["legacy/" + sha] = path


def _apply_ledger(store, root, before, merged):
    from datetime import date
    from decimal import Decimal
    from types import SimpleNamespace

    ledger = Ledger(root)
    pending = {}
    for key, name in merged.items():
        if not key.startswith("account/") or before.get(key) == name:
            continue
        aid = key[8:]
        if (
            not re.fullmatch("[a-f0-9]{32}", aid)
            or not isinstance(name, str)
            or not 1 <= len(name) <= 80
        ):
            raise ValueError("账户格式异常")
        with ledger.connection(write=True) as db:
            if key in before:
                if (
                    db.execute(
                        "UPDATE account SET name=? WHERE id=? AND name=?", (name, aid, before[key])
                    ).rowcount
                    != 1
                ):
                    raise ValueError("账户已变化")
            else:
                db.execute("INSERT INTO account VALUES (?,?,0)", (aid, name))
    for key, name in merged.items():
        if not key.startswith("file/"):
            continue
        _, aid, sha = key.split("/")
        if key in before:
            with ledger.connection() as db:
                row = db.execute(
                    "SELECT result FROM batch WHERE account_id=? AND file_hash=?", (aid, sha)
                ).fetchone()
            count = json.loads(row[0]).get("uncertain_count", 0) if row else 0
            if count:
                pending[sha] = count
            continue
        path = merged.get("legacy/" + sha, f"statements/{sha}.tsv")
        if (
            not market.SHA.fullmatch(sha)
            or not path.startswith(("v1/", "statements/"))
            or ".." in path
        ):
            raise ValueError("原件路径异常")
        data = market.checked(store.get(path), sha)
        if len(data) > 8 * 1024**2:
            raise ValueError("原件过大")
        # Ingest only the parser's unambiguous rows. Never send confirm_lines here.
        result = ledger.ingest(aid, safe_filename(name), data, commit=True)
        if result["uncertain_count"]:
            pending[sha] = result["uncertain_count"]
    for key in merged.keys() | before.keys():
        if before.get(key) == merged.get(key):
            continue
        if key.startswith(("cash/", "equity/")):
            value = Decimal(merged[key]) if key in merged else None
            if value is not None and not 0 <= value <= 10**15:
                raise ValueError("金额超出范围")
            if key.startswith("cash/"):
                ledger.set_opening_cash(key[5:], value)
            else:
                _, aid, day = key.split("/")
                ledger.set_equity_marks(
                    aid, [SimpleNamespace(date=date.fromisoformat(day), equity=value)]
                )
    return pending


def _apply_settings(root, state, before, merged):
    if any(
        before.get(k) != merged.get(k)
        for k in before.keys() | merged.keys()
        if k.startswith(("watch/", "group/"))
    ):
        groups = [v for k, v in merged.items() if k.startswith("group/")]
        ids = {g["id"] for g in groups}
        entries = [
            dict(v, group_ids=[i for i in v["group_ids"] if i in ids])
            for k, v in merged.items()
            if k.startswith("watch/")
        ]
        frame = pl.DataFrame(entries, schema=watchlist._ENTRY_SCHEMA)
        with watchlist.external_write():
            watchlist._write_groups(groups)
            watchlist._write_entries(frame)
    changed = {
        k: merged["pref/" + k]
        for k in PREFS
        if "pref/" + k in merged and merged["pref/" + k] != before.get("pref/" + k)
    }
    if changed:
        preferences.save(changed)
    weekly = {k[7:]: v for k, v in merged.items() if k.startswith("weekly/weekly-desk.")}
    if weekly != read(state / "weekly.json", {}):
        write(state / "weekly.json", weekly)


def snapshot(store, root, state):
    ledger = Ledger(root)
    with TemporaryDirectory() as temp:
        path = Path(temp) / "ledger.sqlite3"
        with ledger.connection() as source:
            if not source.execute("SELECT 1 FROM entry LIMIT 1").fetchone():
                return
            target = sqlite3.connect(path)
            try:
                source.backup(target)
                if target.execute("PRAGMA quick_check").fetchone()[0] != "ok":
                    raise ValueError("账本校验失败")
            finally:
                target.close()
        data = path.read_bytes()
    sha = market.digest(data)
    if read(state / "snapshot.json", "") != sha:
        commit(store, f"snapshots/{sha}.sqlite3", data)
        write(state / "snapshot.json", sha)


def backup_resources(store, state, device):
    from app.services.config_backup import build_backup

    categories = {
        "strategies",
        "strategy_overrides",
        "strategy_pool",
        "custom_signals",
        "custom_factors",
    }
    blob, _ = build_backup(categories=categories)
    with zipfile.ZipFile(io.BytesIO(blob)) as z:
        files = {n: market.digest(z.read(n)) for n in z.namelist() if n != "manifest.json"}
    if not files:
        return
    signature = market.digest(encode(files))
    if read(state / "bundle.json", "") == signature:
        return
    sha = market.digest(blob)
    commit(store, f"resources/{device}-{sha}.zip", blob)
    write(state / "bundle.json", signature)


def sync_personal(store, root, state, device):
    base = read(state / "baseline.json", {})
    decisions = read(state / "choices.json", {})
    for _ in range(3):
        version = latest(store, PREFIX)
        revision = json.loads(store.get(f"{PREFIX}{version:012d}.json")) if version else {}
        remote = revision["items"] if version else {}
        tombstones = revision.get("deleted", {})
        if version < read(state / "accepted.json", 0):
            raise ValueError("个人归档版本回退，已暂停写入")
        origin = dict(remote)
        if not version:
            _register_legacy(store, remote)
        before = _read_personal(root, state)
        local = dict(before)
        # Explicit clears persist an empty file. A missing file is not a deletion.
        for prefix, path in (
            ("watch/", root / "user_data/watchlist.parquet"),
            ("group/", root / "user_data/watchlist_groups.json"),
            ("pref/", root / "user_data/preferences.json"),
            ("weekly/", state / "weekly.json"),
        ):
            if not path.exists():
                for key in base:
                    if key.startswith(prefix) and key in remote:
                        local[key] = remote[key]
        # A stale copy from a device with no baseline cannot silently undo a removal.
        for key in local.keys() & tombstones.keys() - base.keys():
            if key not in remote and read(state / "accepted.json", 0) < tombstones[key]:
                base[key] = {"removed_at_revision": tombstones[key]}
        # A missing database must never publish account or statement deletions.
        for key, value in base.items():
            if key.startswith(("account/", "file/", "legacy/")) or (
                key.startswith(("cash/", "equity/"))
                and "account/" + key.split("/")[1] not in before
            ):
                local.setdefault(key, value)
        merged, conflicts = merge(base, local, remote, decisions)
        write(state / "conflicts.json", conflicts)
        if conflicts:
            return {"conflicts": conflicts, "private_version": version}
        _upload_files(store, root, before, remote)
        if merged != origin:
            deleted = {k: n for k, n in tombstones.items() if k not in merged}
            deleted.update(dict.fromkeys(origin.keys() - merged.keys(), version + 1))
            record = {
                "device": device,
                "parent": version,
                "items": merged,
                "deleted": deleted,
                "created": datetime.now(UTC).isoformat(),
            }
            try:
                commit(store, f"{PREFIX}{version + 1:012d}.json", encode(record))
            except Exception:
                if latest(store, PREFIX) > version:
                    continue
                raise
            version += 1
        if before != _read_personal(root, state):
            raise ValueError("个人数据已改变，等待重试")
        pending = _apply_ledger(store, root, before, merged)
        with watchlist._LOCK, preferences._SAVE_LOCK:
            current = _read_personal(root, state)
            if any(
                current.get(k) != before.get(k)
                for k in current.keys() | before.keys()
                if k.startswith(("watch/", "group/", "pref/", "weekly/"))
            ):
                raise ValueError("自选或偏好已改变")
            _apply_settings(root, state, before, merged)
        write(state / "baseline.json", merged)
        write(state / "accepted.json", version)
        write(state / "choices.json", {})
        snapshot(store, root, state)
        return {
            "conflicts": {},
            "private_version": version,
            "pending_files": len(pending),
            "pending_review": pending,
            "statements": sum(k.startswith("file/") for k in merged),
            "symbols": sum(k.startswith("watch/") for k in merged),
        }
    raise ValueError("远端连续更新，稍后重试")
