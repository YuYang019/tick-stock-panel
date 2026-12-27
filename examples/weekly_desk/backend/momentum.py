"""Versioned public inputs for the midweek reading list, never a trade signal."""

from datetime import date
from hashlib import sha256
import gzip
import json
from pathlib import Path

import numpy as np
import polars as pl

from . import (
    evidence,
    extension,
    priority_snapshot,
    scores,
    validation,
    validation_data,
)

VERSION = "momentum-1"
LOOKBACK = 25  # twenty tracking sessions, today's close and four prior sessions


def screen(keys, close, eligible, opening, upper, amount):
    """Use a separate as-of universe at each close. Input ends on the observation day."""
    if len(close) < 71:
        raise ValueError("连续行情不足")
    c = close[-71:]
    ok = eligible[-71:] & np.isfinite(c) & (c > 0)
    masks = np.lib.stride_tricks.sliding_window_view(ok, 66, axis=0).all(-1)
    if not masks.any(1).all():
        raise ValueError("历史股票池缺失")
    with np.errstate(invalid="ignore", divide="ignore"):
        returns = c[-5:] / c[-6:-1] - 1
        prior = c[-6] / c[0] - 1
        gain = c[-1] / c[-6] - 1
        gap = c[-1] / c[-50:].mean(0) - 1
    medians = np.nanmedian(np.where(masks[1:], returns, np.nan), axis=1)
    market = float(np.median(gain[masks[-1]]))
    past = np.sort(prior[masks[0]])
    money = amount[-5:].mean(0)
    clean = ((opening[-5:] > 0) & (opening[-5:] < upper[-5:] - 0.005)).all(0)
    good = (
        ok.all(0)
        & clean
        & np.isfinite(money)
        & (money > 0)
        & (prior >= np.quantile(past, 0.8))
        & (returns > np.maximum(0, medians[:, None]) + 1e-10).all(0)
        & (gain >= max(0.1, market + 0.1) - 1e-10)
    )
    ids = np.flatnonzero(good)
    leaders = []
    for j in ids[np.argsort(-money[ids], kind="stable")[:2]]:
        leaders.append(
            dict(
                symbol=keys[j],
                close=float(c[-1, j]),
                gain=float(gain[j]),
                market=market,
                spread=float(gain[j] - market),
                prior=float(prior[j]),
                percentile=float(np.searchsorted(past, prior[j]) / len(past)),
                amount=float(money[j]),
                gap=float(gap[j]),
                changes=returns[:, j].tolist(),
                medians=medians.tolist(),
            )
        )
    return dict(
        leaders=leaders,
        count=len(ids),
        market=market,
        universe=int(ok.all(0).sum()),
        hot=[keys[j] for j in np.flatnonzero(gap >= 0.30)],
    )


def _closes(files):
    # A timestamp or another optional quote field may come and go between
    # sessions. Still reject a missing price, date or instrument column.
    schema = pl.read_parquet_schema(files[0])
    columns = ("date", "symbol", "close")
    return pl.scan_parquet(
        list(files),
        schema={k: schema[k] for k in columns},
        extra_columns="ignore",
        hive_partitioning=False,
    ).collect()


def _arrays(root, sessions, raw, features):
    days, files = zip(*sessions, strict=True)
    dates = pl.DataFrame({"date": days}).with_row_index("i")
    quotes = _closes(files)
    axis = quotes.select("symbol").unique().sort("symbol").with_row_index("j")

    def grid(table, cols):
        f = table.join(dates, on="date").join(axis, on="symbol")
        if f.n_unique(["i", "j"]) != len(f) or f["i"].n_unique() != len(days):
            raise ValueError("盘后数据重复或日期不全")
        for col in cols:
            a = np.full((len(days), len(axis)), np.nan)
            a[f["i"].to_numpy(), f["j"].to_numpy()] = f[col].to_numpy()
            yield a

    prices = (
        pl.scan_parquet(
            [root / "kline_daily" / f"date={d}" / "part.parquet" for d in days],
            hive_partitioning=False,
        )
        .select("date", "symbol", "open", "amount")
        .collect()
    )
    limits = validation_data._table(sorted((raw / "stk_limit").glob("*.parquet")), days)
    status = pl.concat(
        [
            pl.read_parquet(f, columns=["trade_date", "ts_code", "listed", "is_st"])
            for f in features
        ]
    ).select(
        pl.col("trade_date").str.to_date("%Y%m%d").alias("date"),
        pl.col("ts_code").alias("symbol"),
        (pl.col("listed") & ~pl.col("is_st")).fill_null(False).alias("ok"),
    )
    opening, money = grid(prices, ["open", "amount"])
    return axis["symbol"].to_list(), (
        next(grid(quotes, ["close"])),
        next(grid(status, ["ok"])) == 1,
        opening,
        next(grid(limits, ["up_limit"])),
        money,
    )


def _week(root, cut):
    from .agent import View

    v = View(root, cut)
    frame = priority_snapshot.read(v)
    if frame["source_id"] != v.source:
        raise ValueError("周中回放与周榜来源不一致")
    return (
        v,
        evidence.analysis(v)["rows"],
        list(
            dict.fromkeys(
                frame["selected"] + [r["symbol"] for r in frame["rows"][:100]]
            )
        ),
    )


def _candidates(root, day, leaders, cache):
    """Archive scoring inputs. Browser reuses the same selector for live and missed sessions."""
    cut = extension.complete_friday(day)
    if cut not in cache:
        cache.clear()
        cache[cut] = _week(root, cut)
    v, study, weekly = cache[cut]
    keys = list(v.stocks)
    weeks = extension.calendar(root, day, 84)
    ds, bars, ends = evidence.load(weeks, keys)
    if ds[int(ends[-2])] != v.day:
        raise ValueError("基准周不匹配")
    items = evidence.events(bars, ds, ends, scores.Settings(), first=len(ds) - 1)
    acts = evidence.motion.sequence(bars, ds)
    rows = []
    required = set(weekly) | set(leaders)
    for j, k in enumerate(keys):
        r = v.stocks[k]
        a = bars[-20:, j]
        if not np.isfinite(a).all() or (a[:, 3:] <= 0).any() or not r.get("close"):
            continue
        close, vol = a[:, 3], a[:, 4]
        high = study[k]["h4"]
        line = r.get("m10")
        br = bool(high and r["close"] <= high < close[-1])
        re = bool(line and r["close"] < line <= close[-1])
        event = any(
            e["type"] in ("surge", "rebound", "recover_line")
            and e["confirmed_on"] == ds[-1]
            for e in items[j]
        )
        move = next(
            (
                key
                for key in ("lost", "pause", "advance", "breakout")
                if acts[j].get(key) == ds[-1]
            ),
            None,
        )
        old = bool(
            close[-1] > r["close"]
            and (br or re or event or move in ("advance", "breakout"))
        )
        total = study[k]["scores"]["general"]["total"]
        if total is None or not old and k not in required:
            continue
        level = high if br else line if re else None
        firm = bool(level and ds[-2] > v.day and min(close[-2:]) > level)
        rows.append(
            [
                k,
                total,
                firm,
                sum(int(close[-1] > close[-n:].mean()) for n in (5, 10, 20)),
                float(vol[-1] / vol[-6:-1].mean()),
                float(close[-1] / r["close"] - 1),
                "突破" if br else "收复" if re else "日线",
                old,
            ]
        )
    labels = {
        k: [
            v.stocks[k].get("l1_name"),
            v.stocks[k].get("l2_name"),
            v.stocks[k].get("l3_name"),
        ]
        for k in required | {r[0] for r in rows}
        if k in v.stocks
    }
    return dict(week=v.day, source=v.source, weekly=weekly, labels=labels, rows=rows)


def folder(root):
    return Path(root) / "research" / "weekly-daily" / VERSION


def load(root, day):
    try:
        obj = json.loads(gzip.decompress((folder(root) / (day + ".gz")).read_bytes()))
        if (
            obj["day"] == day
            and obj["version"] == VERSION
            and isinstance(obj["leaders"], list)
            and all(isinstance(x, dict) and "symbol" in x for x in obj["leaders"])
            and isinstance(obj["hot"], list)
            and isinstance(obj["previous"], list)
            and (
                "week" not in obj
                or (
                    isinstance(obj["rows"], list)
                    and isinstance(obj["labels"], dict)
                    and isinstance(obj["weekly"], list)
                )
            )
        ):
            return obj
    except (KeyError, OSError, EOFError, ValueError, TypeError):
        pass
    return None


def update(root, day, revision, *, manual=False):
    raw = validation.raw_path(root)
    cut = date.fromisoformat(day)
    weeks = extension.calendar(root, cut, 32)
    sessions = [pair for w in weeks for pair in w][-96:]
    if len(sessions) < 76 or sessions[-1][0] != cut:
        raise ValueError("缺少连续盘后行情")
    features = sorted(
        {extension.archive_paths(root, d.strftime("%Y%m%d"))[0] for d, _ in sessions}
    )
    calendar = validation_data._calendar(raw, weeks, cut)
    source = (
        [p for _, p in sessions]
        + features
        + [root / "kline_daily" / f"date={d}" / "part.parquet" for d, _ in sessions]
        + [raw / "cal.parquet", *sorted((raw / "stk_limit").glob("*.parquet"))]
    )

    def signature():
        return sha256(
            repr((VERSION, revision, extension._stamp(source))).encode()
        ).hexdigest()

    stamp = signature()
    # An interactive refresh needs only four earlier sessions. The next
    # unattended pass also fills the remaining recent history.
    count = 5 if manual else LOOKBACK
    pending = []
    for i in range(max(70, len(sessions) - count), len(sessions)):
        d = sessions[i][0]
        obj = load(root, str(d))
        if obj is None or (d == cut and obj.get("stamp") != stamp):
            pending.append(i)
    if not pending:
        return
    keys, arrays = _arrays(root, sessions, raw, features)
    cache = {}
    for i in pending:
        d = sessions[i][0]
        frame = screen(keys, *(a[: i + 1] for a in arrays))
        frame.update(
            missing=[keys[j] for j in np.flatnonzero(~(arrays[0][i] > 0))],
            day=str(d),
            version=VERSION,
            stamp=stamp,
            previous=[str(v) for v, _ in sessions[i - 4 : i]],
        )
        if not validation_data._completed(d, calendar):
            frame.update(
                _candidates(root, d, [r["symbol"] for r in frame["leaders"]], cache)
            )
        if stamp != signature():
            raise ValueError("行情刚更新")
        validation._atomic(
            folder(root) / (str(d) + ".gz"),
            gzip.compress(
                json.dumps(frame, ensure_ascii=False, allow_nan=False).encode(),
                compresslevel=3,
            ),
        )


def recent(root, day):
    paths = sorted(p for p in folder(root).glob("????-??-??.gz") if p.stem <= day)
    return [row for path in paths[-26:] if (row := load(root, path.stem))]


def public(root, symbol, cut):
    """Public market evidence only. Never report account-specific inclusion."""
    if not root:
        return None
    history = recent(root, str(cut))
    for row in reversed(history):
        for item in row["leaders"]:
            if item["symbol"] == symbol:
                fields = "symbol close gain market spread prior percentile amount gap changes medians".split()
                return dict(
                    day=row["day"],
                    version=VERSION,
                    as_of=str(cut),
                    observed_through=history[-1]["day"],
                    high_deviation=symbol in history[-1]["hot"],
                    **{k: item[k] for k in fields if k in item},
                )
    return None
