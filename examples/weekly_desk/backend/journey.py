"""Point-in-time evidence for the observation list and detail viewer. No strategy inputs."""

from datetime import date
from functools import lru_cache

import numpy as np
import polars as pl
from fastapi import HTTPException

from . import extension as ext, history

SPAN = 240
START = "2018-01-01"


def traits(x):
    """Two adjacent 20-return windows share their boundary close."""
    if len(x) != 21 or not np.isfinite(x).all() or x.min() <= 0:
        return None
    drops = np.flatnonzero(x[1:18] < x[:17])
    repaired = sum(x[i + 2 : i + 5].max() >= x[i] for i in drops)
    return dict(
        draw=round(float(1 - (x / np.maximum.accumulate(x)).min()), 8),
        repaired=int(repaired),
        drops=len(drops),
        repair=float(repaired / len(drops)) if len(drops) else None,
    )


def trace(days, prices, *, latest_only=False):
    """Freeze each peak at the first 10% dip, then observe another 20 closes after recovery."""
    start = -SPAN
    rows = []
    events, rounds = [], []
    active = None
    for i, (day, x) in enumerate(zip(days, prices, strict=True)):
        valid = bool(np.isfinite(x) and x > 0)
        if i - start >= SPAN:
            events, rounds = [], []
            active = None
            if i >= 120 and day >= START:
                window = prices[i - 120 : i + 1]
                if (
                    np.isfinite(window).all()
                    and window.min() > 0
                    and window[-2] < 1.3 * window[:-1].min()
                    and x >= 1.3 * window[1:].min()
                ):
                    start, peak_day, peak, floor = i, day, x, window[1:].min()
                    low_day = days[
                        i - 119 + int(np.flatnonzero(window[1:] == floor)[-1])
                    ]
                    double_day = None
                    doubled = False
                    incomplete = False
                    events = [dict(day=day, index=i, kind="start", price=float(x))]
        row = dict(
            day=day,
            close=float(x) if valid else None,
            state="观察中" if valid else "缺少行情",
            priority=False if valid else None,
        )
        if events:
            incomplete |= not valid
            for q in reversed(rounds):
                if q["back"] is None:
                    continue
                if i - q["back_index"] > 20:
                    break
                if not valid:
                    q["gap"] = True
                    continue
                for field, threshold in (("below", 1), ("lost", 0.9)):
                    if q[field] is None and x < q["high"] * threshold:
                        q[field] = day
                        events.append(
                            dict(
                                day=day,
                                index=i,
                                kind=field,
                                price=float(x),
                                number=q["number"],
                            )
                        )
                q["held"] = (
                    i - q["back_index"] == 20 and not q["gap"] and not q["below"]
                )
        if events and valid:
            if x >= peak:
                peak, peak_day = x, day
            state = "继续走强" if x == peak else "整理中"

            def add(kind):
                events.append(
                    dict(
                        day=day, index=i, kind=kind, price=float(x), number=len(rounds)
                    )
                )

            if not doubled and x >= floor * 2:
                doubled = True
                double_day = day
                add("double")
            if active is None and x <= peak * 0.90:
                active = dict(
                    number=len(rounds) + 1,
                    high=float(peak),
                    high_day=peak_day,
                    dip=day,
                    dip_index=i,
                    deep=None,
                    back=None,
                    below=None,
                    lost=None,
                    worst=0.0,
                    gap=False,
                    held=False,
                )
                rounds.append(active)
                if not (doubled and x <= peak * 0.8):
                    add("dip")
            if active is not None:
                q = active
                q["duration"] = i - q["dip_index"]
                q["worst"] = min(q["worst"], float(x / q["high"] - 1))
                if doubled and q["deep"] is None and x <= q["high"] * 0.8:
                    q.update(deep=day, deep_index=i)
                    add("deep")
                if x >= q["high"]:
                    q.update(back=day, back_index=i)
                    row.update(
                        elapsed=i - q.get("deep_index", q["dip_index"]),
                        reclaimed=q["high"],
                    )
                    state = "收复前高"
                    add("back" if q["deep"] else "recover")
                    active = None
                else:
                    state = (
                        "深度回撤"
                        if x <= peak * 0.8
                        else "回撤中"
                        if x <= peak * 0.9
                        else "修复中"
                    )
            elif rounds and i - rounds[-1]["back_index"] <= 20:
                q = rounds[-1]
                if x < q["high"]:
                    state = "再次失守" if x < q["high"] * 0.9 else "跌回线下"
                else:
                    state = (
                        "守住前高" if not q["gap"] and not q["below"] else "站上前高"
                    )
            if i == start:
                state = "首次转强"
            row.update(
                state=state,
                gain=float(x / prices[start] - 1),
                draw=float(x / peak - 1),
                peak=float(peak),
                level=active["high"] if active else None,
                priority=bool(active and active["deep"]),
                incomplete=incomplete,
            )
        elif active:
            active["gap"] = True
            active["duration"] = i - active["dip_index"]
        if events and valid and (not latest_only or i == len(prices) - 1):
            # Snapshot the first deep round separately. The rolling last
            # three rounds can no longer contain it after a later recovery.
            deep = next((a for a in rounds if a["deep"]), None)
            row["episode"] = dict(
                day=day,
                low_day=low_day,
                low=float(floor),
                start=days[start],
                entry=float(prices[start]),
                peak_day=peak_day,
                peak=float(peak),
                double=double_day,
                state=row["state"],
                incomplete=bool(incomplete),
                first_deep={
                    k: deep[k]
                    for k in ("high", "high_day", "deep", "back", "lost", "gap")
                }
                if deep
                else None,
            )
        if latest_only:
            continue
        # Never share mutable follow-up fields with a preceding replay day.
        row["rounds"] = [q.copy() for q in rounds[-3:]]
        row["events"] = events.copy()
        if i >= len(days) - SPAN:
            row.update(
                before=traits(prices[i - 40 : i - 19]) if i >= 40 else None,
                now=traits(prices[max(0, i - 20) : i + 1]),
            )
        rows.append(row)
    return row if latest_only else rows


@lru_cache(maxsize=2)
def _weekly(root, cut, stamp):
    """Batch the dated industry membership and weekly closes across all symbols."""
    weeks = ext.calendar(root, cut, 104)
    pools = history._pools(root, weeks, cut, 13)
    files = [week[-1][1] for week in weeks]
    quotes = (
        ext._quotes(files, ["close"])
        .filter((pl.col("volume") > 0) & (pl.col("close") > 0))
        .select("date", "symbol", "close")
        .collect()
    )
    if quotes.n_unique(["date", "symbol"]) != quotes.height:
        raise HTTPException(409, "周收行情重复")
    frames = quotes.partition_by("date", as_dict=True)
    output = []
    periods = ext.name_periods(root)
    for i, pool in enumerate(pools, 13):
        day = weeks[i][-1][0]
        previous = weeks[i - 13][-1][0]
        if (day,) not in frames or (previous,) not in frames:
            output.append((str(day), None))
            continue
        pool = ext.dated_labels(pool, periods, day.strftime("%Y%m%d"))
        current = frames[(day,)].select("symbol", "close")
        prior = frames[(previous,)].select("symbol", prior="close")
        ranked = (
            pool.select("symbol", "name", "l3_name", "l3_code")
            .drop_nulls("l3_name")
            .join(current, on="symbol")
            .join(prior, on="symbol")
            .with_columns(gain=pl.col("close") / pl.col("prior") - 1)
            .sort(["gain", "symbol"], descending=[True, False])
        )
        output.append((str(day), ranked))
    return output


def peers(frames, symbol):
    result = {}
    for i, (day, frame) in enumerate(frames):
        if frame is None:
            continue
        own = frame.filter(pl.col("symbol") == symbol)
        if not own.height:
            continue
        sector = own["l3_name"][0]
        code = own["l3_code"][0]
        match = pl.col("l3_code") == code if code else pl.col("l3_name") == sector
        group = frame.filter(match)
        keys = group["symbol"].to_list()
        old = frames[i - 4][1] if i >= 4 else None
        previous = old.filter(match) if old is not None else None
        result[day] = dict(
            sector=sector,
            name=own["name"][0],
            rank=keys.index(symbol) + 1,
            count=len(keys),
            leaders=group.select("symbol", "name", "gain").head(3).to_dicts(),
            old_name=previous["name"][0]
            if previous is not None and previous.height
            else None,
            old=previous["symbol"][0]
            if previous is not None and previous.height
            else None,
        )
    return result


def read(view, symbol, through):
    return _project(view, (symbol,), through, False)


def summary(view, symbols, through):
    return _project(view, tuple(sorted(set(symbols))), through, True)


def _project(view, symbols, through, batch):
    symbol = symbols[0]
    if not all(k in view.stocks for k in symbols):
        raise HTTPException(404, "当前截面无此股票")
    if through < date.fromisoformat(view.day):
        raise HTTPException(422, "走势截止日与观察日期不符")
    if through > view.request_day:
        return view.reply(symbol=symbol, unavailable=True)
    weeks = ext.calendar(view.root, through, count=10000)
    if weeks[-1][-1][0] != through:
        return view.reply(symbol=symbol, unavailable=True)
    paths = ext.archive_paths(view.root, through.strftime("%Y%m%d"))
    if not paths:
        return view.reply(unavailable=True, reason="archive_pending")
    files = [p for week in weeks for _, p in week]
    stamp = ext._stamp(files)
    dates = [d for week in weeks for d, _ in week]

    def compute():
        ext.check_dates(view.root, paths, weeks, through, daily=True)
        prices = (
            ext._quotes(files, ["close"])
            .filter(
                pl.col("symbol").is_in(symbols)
                & (pl.col("volume") > 0)
                & (pl.col("close") > 0)
            )
            .select("symbol", "date", "close")
            .collect()
        )
        if prices.n_unique(["date", "symbol"]) != prices.height:
            raise HTTPException(409, "日线重复")
        values_by_symbol = {k: {} for k in symbols}
        for key, session, price in prices.iter_rows():
            values_by_symbol[key][session] = price
        if batch:
            flags, episodes = {}, {}
            days = list(map(str, dates))
            for key, series in values_by_symbol.items():
                line = np.array([series.get(d, np.nan) for d in dates])
                latest = trace(days, line, latest_only=True)
                flags[key] = dict(close=latest["close"], priority=latest["priority"])
                if latest.get("episode"):
                    episodes[key] = latest["episode"]
            if ext._stamp(files) != stamp:
                raise HTTPException(409, "行情已更新，请重试")
            return dict(through=str(through), flags=flags, episodes=episodes)
        values = values_by_symbol[symbol]
        close = np.array([values.get(d, np.nan) for d in dates])
        rows = trace([str(d) for d in dates], close)[-SPAN:]
        weekly = [w for w in weeks if w[-1][0] <= view.cut]
        weekly_days = [w[-1][0] for w in weekly]
        pos = {d: i for i, d in enumerate(dates)}
        complete = {}
        try:
            complete = peers(_weekly(view.root, view.cut, (view.stamp, stamp)), symbol)
        except HTTPException as exc:
            if exc.status_code != 422:
                raise
        for i, d in enumerate(weekly_days):
            if i < max(9, len(weekly_days) - 104):
                continue
            mean = close[[pos[x] for x in weekly_days[i - 9 : i + 1]]].mean()
            complete.setdefault(str(d), {})["ma10"] = (
                float(mean) if np.isfinite(mean) else None
            )
        if ext._stamp(files) != stamp:
            raise HTTPException(409, "行情已更新，请重试")
        return dict(symbol=symbol, days=rows, weeks=complete)

    return view.reply(
        **ext._singleflight(
            ("journey", batch, symbols, view.cut, view.stamp, stamp), compute
        )
    )
