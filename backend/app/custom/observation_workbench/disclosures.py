import hashlib
import json
from contextlib import nullcontext
from datetime import UTC, date, datetime, timedelta
from math import isfinite
from pathlib import Path
from threading import Lock

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.data_providers import observation
from app.services.fs_utils import atomic_write_text

_publish = Lock()


class QuarterKey(BaseModel):
    model_config = ConfigDict(extra="forbid")
    provider: str | None = Field(default=None, min_length=1, max_length=80)
    period: date = Field(ge=date(1990, 1, 1))

    @field_validator("period")
    @classmethod
    def quarter_end(cls, value):
        if (value.month, value.day) not in {(3, 31), (6, 30), (9, 30), (12, 31)}:
            raise ValueError("报告期须为季末日期")
        return value


class ReportKey(QuarterKey):
    symbol: str = Field(pattern=r"^[0-9]{6}\.OF$")


def previous_quarter(period):
    return date(period.year, period.month - 2, 1) - timedelta(days=1)


def sources():
    return observation.plugins_for(observation.FUND)


def directory(root, provider):
    return Path(root) / 'observation_disclosures' / 'v1' / hashlib.sha256(provider.encode()).hexdigest()


def _path(root, key):
    return directory(root, key.provider) / key.symbol / f"{key.period}.json"


def _load(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None


def sync(root, key, fetch, today, *, publish=nullcontext):
    if key.period > today:
        raise ValueError("报告期尚未结束")
    holdings, assets = fetch(key.symbol, key.period)
    updates = {"reports": {}, "assets": {}}
    for frame, section in ((holdings, "reports"), (assets, "assets")):
        for row in frame.iter_rows(named=True):
            ann = row['ann_date']
            if not isinstance(ann, date) or not key.period <= ann <= today:
                raise ValueError("披露日期无效")
            day = ann.isoformat()
            if section == "assets":
                total = row['portfolio_nav_yuan']
                if total is None:
                    continue
                if not isfinite(total) or total <= 0 or day in updates[section]:
                    raise ValueError("基金合计净资产不唯一或无效")
                updates[section][day] = total
            else:
                positions = updates[section].setdefault(day, {})
                symbol, value = row['symbol'], row['market_value_yuan']
                if not symbol or symbol in positions or value is None or not isfinite(value) or value <= 0:
                    raise ValueError("同批持仓重复或市值无效")
                positions[symbol] = value
    if not updates['reports']:
        raise ValueError("未取得该基金该季持仓，请核对代码或稍后再试；已有快照未改动")
    path = _path(root, key)
    with _publish:
        snapshot = _load(path) or {"reports": {}, "assets": {}}
        before = json.dumps(snapshot, sort_keys=True)
        first_seen = snapshot.setdefault('first_seen', {})
        fetched_at = datetime.now(UTC).isoformat()
        for section, batches in updates.items():
            for day, batch in batches.items():
                if day in snapshot[section] and snapshot[section][day] != batch:
                    raise ValueError("同一公告日返回内容发生变化，无法区分修订批次，保留原快照")
                first_seen.setdefault(f'{section}:{day}', fetched_at)
            snapshot[section].update(batches)
        path.parent.mkdir(parents=True, exist_ok=True)
        if json.dumps(snapshot, sort_keys=True) != before:
            with publish():
                atomic_write_text(path, json.dumps(snapshot, allow_nan=False))
    return {"batches": len(snapshot['reports'])}


def lookup(root, key, as_of):
    snapshot = _load(_path(root, key))
    result = {**key.model_dump(), "as_of": as_of, "status": "not_synced", "holdings": [], "concentration_pct": None,
              "ann_date": None, "nav_ann_date": None, "reported_count": None, "top10_complete": False}
    if snapshot is None:
        return result
    cutoff = as_of.isoformat()
    ann = min((day for day in snapshot['reports'] if day < cutoff), default=None)
    if ann is None:
        return {**result, "status": "not_disclosed"}
    ranked = sorted(snapshot['reports'][ann].items(), key=lambda pair: (-pair[1], pair[0]))[:10]
    nav_day = max((day for day in snapshot['assets'] if day < cutoff), default=None)
    count = len(snapshot['reports'][ann])
    pct = 100 * sum(value for _, value in ranked) / snapshot['assets'][nav_day] if nav_day and count == 10 else None
    return {**result, "status": "disclosed", "ann_date": ann, "nav_ann_date": nav_day,
            "reported_count": count, "top10_complete": count == 10,
            "concentration_pct": pct if pct is not None and 0 <= pct <= 100 else None,
            "holdings": [{"symbol": symbol, "market_value_yuan": value} for symbol, value in ranked]}


def compare(root, key, as_of):
    current = lookup(root, key, as_of)
    period = key.period
    history = []
    for offset in range(8):
        point = current if offset == 0 else lookup(root, key.model_copy(update={"period": period}), as_of)
        history.append({field: point[field] for field in ('period', 'ann_date', 'status', 'concentration_pct')})
        period = previous_quarter(period)
    return {**current, 'history': history}
