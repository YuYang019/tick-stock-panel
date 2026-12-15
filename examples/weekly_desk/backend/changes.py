"""Follow the original constituents of a signal using completed weekly snapshots."""

from datetime import date, timedelta
from hashlib import sha256
from statistics import median
import json
import os
from tempfile import NamedTemporaryFile

from fastapi import HTTPException
import polars as pl

from . import extension, lead

VERSION = "sw3-1"
ROUTES = ("reclaim", "trend")
FIELDS = (
    "symbol",
    "name",
    "close",
    "m10",
    "m24",
    "rps",
    "vol",
    "r13",
    "danger",
    "twice",
)
WINDOW = 18  # four prior cross sections + signal week + thirteen follow-up weeks


def _ratio(a, b):
    return a / b if a is not None and b else None


def _difference(a, b):
    return a - b if a is not None and b is not None else None


def _groups(frame):
    day = frame["day"][0]
    if frame["day"].n_unique() != 1 or frame["symbol"].n_unique() != len(frame):
        raise ValueError("bad cross section")
    if not frame["l3_code"].count():
        raise HTTPException(422, "缺少申万三级代码，无法跟踪原始行业。")
    frame = frame.with_columns(reclaim=pl.col("reclaim") & ~pl.col("repeated"))
    median = frame["r13"].median()
    amount = frame["amount"].sum()
    # Equal prices can straddle the average by one binary rounding unit.
    above = pl.col("close") > pl.col("m10") * (1 + 1e-12)
    valid = frame.select(above).to_series()
    market = dict(
        day=day,
        median=median,
        total=len(frame),
        classified=frame["l3_code"].count(),
        amount_valid=frame["amount"].count(),
        valid=valid.count(),
        above=_ratio(valid.sum(), valid.count()),
    )
    for key, field in (("highs", "new_high"), ("lows", "new_low")):
        market[key] = frame[field].sum() if frame[field].count() else None
        market[key + "_valid"] = frame[field].count()
    summary = (
        frame.filter(pl.col("l3_code").is_not_null() & pl.col("l3_name").is_not_null())
        .group_by("l3_code")
        .agg(
            pl.col("l3_name").first().alias("name"),
            pl.len().alias("n"),
            pl.col("r13").median().alias("median"),
            pl.col("rps").median().alias("rps"),
            pl.col("amount").sum().alias("amount"),
            pl.col("amount").count().alias("amount_valid"),
            pl.col("amount").max().alias("leader"),
            above.count().alias("valid"),
            above.sum().alias("above"),
            pl.col("trend", "reclaim").sum(),
        )
    )
    groups = {}
    active = set()
    for g in summary.iter_rows(named=True):
        code = g.pop("l3_code")
        g["above"] = _ratio(g["above"], g["valid"])
        g["relative"] = _difference(g["median"], median)
        total, leader = g.pop("amount"), g.pop("leader")
        g["share"] = _ratio(total, amount) if g["amount_valid"] else None
        g["share_without_leader"] = _ratio(_difference(total, leader), amount)
        groups[code] = g
        for route in ROUTES:
            if g[route] >= 3 and 4 * g[route] >= g["n"]:
                active.add((code, route))
    return market, groups, active, frame


def _facts(row):
    facts = {key: row.get(key) for key in FIELDS}
    if row.get("phase_v1"):
        facts["phase_v1"] = row["phase_v1"]
    return facts


def _stock(start, price_rows, days, code, route):
    sym = start["symbol"]
    basis = "m24" if route == "reclaim" else "m10"
    failed = repaired = failed_line = None
    for idx, quotes in enumerate(price_rows):
        row = quotes.get(sym, {})
        c, ma = row.get("close"), row.get(basis)
        missing = c is None or ma is None or row.get("suspended") is True
        above = not missing and c > ma * (1 + 1e-12)
        if (
            not missing
            and c < ma * (1 - 1e-12)
            and (route == "reclaim" or row["twice"])
        ):
            if not failed or repaired:
                failed, repaired, failed_line = days[idx], None, ma
        if above and failed and not repaired:
            repaired = days[idx]
    return dict(
        **_facts(start),
        latest=_facts(row) if row else None,
        changed_industry=bool(row and row["l3_code"] != code),
        suspended=row.get("suspended"),
        outside=not row,
        missing=missing,
        above=above,
        ahead=c is not None and not row.get("suspended") and c > start["close"],
        failed=failed,
        failed_line=failed_line,
        repaired=repaired,
        lost=bool(failed and not repaired and not missing),
        rps_change=_difference(row.get("rps"), start["rps"]),
    )


def _cycle_cohort(frame, future=()):
    """Lock the all-market reversal list before inspecting any later quotes."""
    rows = frame.filter(pl.col("reclaim") & ~pl.col("repeated"))
    picks = []
    for row in rows.select("symbol", "close", "phase_v1").iter_rows(named=True):
        p = row["phase_v1"] or {}
        rank = (p.get("ranks") or {}).get("reclaim") or {}
        picks.append(
            dict(
                symbol=row["symbol"],
                close=row["close"],
                high_vol=rank.get("high_vol"),
                sigma13=p.get("sigma13"),
            )
        )
    result = dict(day=frame["day"][0], items=picks)
    if len(future) != 13:
        return result
    for pick in picks:
        prices = [week.get(pick["symbol"]) for week in future]
        base = pick["close"]
        pick.update(
            ret13=prices[-1] / base - 1 if base and prices[-1] else None,
            loss20=min(prices) <= base * (0.8 + 1e-12)
            if base and all(prices)
            else None,
        )

    def score(group):
        priced = [p["ret13"] for p in group if p["ret13"] is not None]
        paths = [p["loss20"] for p in group if p["loss20"] is not None]
        return dict(
            n=len(group),
            valid=len(priced),
            paths=len(paths),
            downs=sum(paths),
            median=median(priced) if priced else None,
            winners=sum(r >= 0.2 - 1e-12 for r in priced),
        )

    result.update(
        all=score(picks),
        high=score([p for p in picks if p["high_vol"] is True]),
        kept=score([p for p in picks if p["high_vol"] is not True]),
        unknown=sum(p["high_vol"] is None for p in picks),
    )
    return result


def report(frames, index=None, *, marks=(), benchmark=None):
    if len(frames) < 5:
        raise ValueError("need four prior observations")
    observations = lead.observe(frames, marks, benchmark)
    frames = frames[-WINDOW:]
    markets, groups, active, frames = zip(*(_groups(f) for f in frames))
    days = [m["day"] for m in markets]
    if sorted(set(days)) != days:
        raise ValueError("ambiguous observation dates")
    starts = []
    symbols = set()
    for i in range(4, len(days)):
        fresh = active[i].difference(*active[i - 4 : i])
        if not fresh:
            continue
        subsets = (
            frames[i]
            .filter(pl.col("reclaim") | pl.col("trend"))
            .partition_by("l3_code", as_dict=True)
        )
        for code, route in sorted(fresh):
            stocks = subsets[code,].filter(pl.col(route)).sort("symbol")
            symbols.update(stocks["symbol"])
            starts.append((i, code, route, stocks))
    # Today's additional triggers need not have belonged to any prior event.
    previous_rps = dict(frames[-2].select("symbol", "rps").iter_rows())
    rows = [
        {
            r["symbol"]: r
            for r in f.filter(pl.col("symbol").is_in(sorted(symbols))).iter_rows(
                named=True
            )
        }
        for f in frames
    ]
    current = {}
    for row in (
        frames[-1].filter(pl.col("reclaim") | pl.col("trend")).iter_rows(named=True)
    ):
        for route in ROUTES:
            if row[route]:
                current.setdefault((row["l3_code"], route), []).append(row)
    events = []
    for i, code, route, stocks in starts:
        then = groups[i][code]
        now = groups[-1].get(code)
        prev = groups[-2].get(code)
        original = set(stocks["symbol"])
        members = [
            _stock(r, rows[i:], days[i:], code, route)
            for r in stocks.iter_rows(named=True)
        ]
        for member in members:
            sym = member["symbol"]
            member["closes"] = [week.get(sym, {}).get("close") for week in rows[4:]]
            member["rps_week"] = _difference(
                rows[-1].get(sym, {}).get("rps"), previous_rps.get(sym)
            )
        added = [
            _facts(r)
            for r in current.get((code, route), [])
            if r["symbol"] not in original
        ]
        for member in added:
            member["rps_week"] = _difference(
                member["rps"], previous_rps.get(member["symbol"])
            )
        events.append(
            dict(
                id=f"{VERSION}/{days[i]}/{code}/{route}",
                day=days[i],
                age=len(days) - 1 - i,
                industry=then["name"],
                code=code,
                route=route,
                then=then,
                now=now,
                previous=prev,
                before=groups[i - 1].get(code),
                stocks=members,
                added=added,
                **{
                    field: sum(s[field] for s in members)
                    for field in ("above", "ahead", "missing", "lost")
                },
            )
        )
    events.sort(
        key=lambda x: (
            x["age"],
            -len(x["stocks"]) / x["then"]["n"],
            -len(x["stocks"]),
            x["code"],
            x["route"],
        )
    )
    last = date.fromisoformat(days[-1])
    friday = last + timedelta(days=4 - last.weekday())
    data = dict(
        day=days[-1],
        rule=VERSION,
        price_basis="qfq",
        source="申万三级 · 当周上市非 ST",
        available_at=f"{friday}T16:00:00+08:00",
        review_after=str(friday + timedelta(days=7)),
        window=days[4:],
        market=markets[-1],
        previous_market=markets[-2],
        index=index,
        events=events,
        lead=observations,
    )
    if "phase_v1" in frames[-1].columns:
        cycle = dict(current=_cycle_cohort(frames[-1]), quarter=None)
        if len(frames) >= 14 and len(marks) >= 13 and "phase_v1" in frames[-14].columns:
            cycle["quarter"] = _cycle_cohort(frames[-14], marks[-13:])
        data["cycle_v1"] = cycle
    data["revision"] = sha256(_encode(data)).hexdigest()
    return data


def _encode(data):
    return json.dumps(
        data, allow_nan=False, ensure_ascii=False, sort_keys=True, separators=(",", ":")
    ).encode()


def archive(root, data, *, swing=False):
    """Only public observations. Concurrent writers publish identical complete bytes."""
    return publish(
        root / "research" / ("weekly-swing" if swing else "weekly-desk"), data
    )


def publish(folder, data):
    dest = folder / data["day"] / (data["revision"] + ".json")
    dest.parent.mkdir(parents=True, exist_ok=True)
    encoded = _encode(data)
    if dest.exists():
        if dest.read_bytes() != encoded:
            raise OSError("Existing archive differs from computed observations")
        return dest
    f = NamedTemporaryFile(dir=dest.parent, delete=False)
    try:
        with f:
            f.write(encoded)
        os.replace(f.name, dest)
    finally:
        if os.path.exists(f.name):
            os.unlink(f.name)
    return dest


def _index(data, weeks):
    # Never let a missing month-end quote substitute an earlier close.
    ends = [w[-1][0] for w in weeks[-20:]]
    months = {}
    for w in weeks:
        for day, _ in w:
            if day.strftime("%Y-%m") < ends[-1].strftime("%Y-%m"):
                months[day.strftime("%Y-%m")] = day
    last_months = list(months.values())[-2:]
    dates = sorted(set(ends + last_months))
    files = [
        data / "kline_index_daily" / f"date={day}" / "part.parquet" for day in dates
    ]
    return ends, last_months, [p for p in files if p.is_file()]


def _benchmark(ends, months, files):
    if not files:
        return None
    try:
        quotes = (
            pl.scan_parquet(files)
            .filter(
                (pl.col("symbol") == "000001.SH")
                & pl.col("date").is_in(ends + months)
                & (pl.col("close") > 0)
            )
            .select("date", "close")
            .collect()
        )
        if quotes["date"].n_unique() != len(quotes):
            return None
        prices = dict(quotes.iter_rows())
        average = (
            sum(prices[d] for d in ends) / 20
            if len(ends) == 20 and all(d in prices for d in ends)
            else None
        )
        monthly = (
            prices[months[-1]] / prices[months[-2]] - 1
            if len(months) == 2 and all(d in prices for d in months)
            else None
        )
        return dict(
            symbol="000001.SH",
            close=prices.get(ends[-1]),
            m20=average,
            month=str(months[-1]) if months else None,
            monthly=monthly,
        )
    except (OSError, pl.exceptions.PolarsError):
        return None


def read(data, as_of=None, *, persist=True):
    from . import history

    cut = extension.complete_friday(as_of)
    enabled = extension.phase_enabled()
    count = lead.WINDOW if enabled else 26

    def inputs():
        weeks = extension.calendar(data, cut, count + history.WARMUP)
        index = _index(data, weeks)
        csi = [
            data / "kline_index_enriched" / f"date={w[-1][0]}" / "part.parquet"
            for w in weeks[history.WARMUP :]
        ]
        files = [
            data / "research/p0/current.json",
            *(path for path in csi if path.is_file()),
            *[p for w in weeks for _, p in w],
            *index[2],
        ]
        return extension._stamp(files), index, csi

    stamp, index, csi = inputs()

    def compute():
        marks = []
        # Shorter P0 archives still support the original 13-week review or events.
        for size in dict.fromkeys((count, 26, WINDOW)):
            marks.clear()
            try:
                frames = history.frames(data, cut, count=size, marks=marks)
                break
            except HTTPException as exc:
                if exc.status_code != 422 or size == WINDOW:
                    raise
        result = report(
            frames, _benchmark(*index), marks=marks, benchmark=lead.read_index(csi)
        )
        if stamp != inputs()[0]:
            raise HTTPException(409, "行情或行业归档已变化，请重试。")
        if not persist:
            return _encode(result)
        try:
            archive(data, result)
            result["archived"] = True
        except OSError:
            result["archived"] = False
        return _encode(result)

    return extension._singleflight(
        ("changes", VERSION, enabled, data, cut, stamp, persist), compute
    )
