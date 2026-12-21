"""Freeze each watch list before following its original constituents."""

from statistics import median

import numpy as np
import polars as pl

from . import rotation

HORIZON = 4
QUARTER = 13
MATURE = HORIZON + QUARTER
WINDOW = rotation.WINDOW + MATURE
METHODS = ("strength", "both", "divergence", "rotation")


def _top(board, method):
    if method == "strength":
        return board["strength"]
    return [item for item in board["items"] if item["route"] in (method, "both")][:3]


def _score(symbols, days, quotes, gap):
    """Legacy values span the entire review period, even at 13 or 17 weeks."""
    base = quotes[3]

    def relative(mark):
        ratios = [mark[s] / base[s] for s in symbols if mark.get(s) and base.get(s)]
        return median(ratios) if len(ratios) * 5 >= len(symbols) * 4 else np.nan

    path = np.array([relative(q) for q in quotes])
    hits = np.flatnonzero(rotation.crossed(path[None, :])[0])
    first = days[hits[0]] if len(hits) else None
    known = np.isfinite(path).all()
    above = np.flatnonzero(
        (path[4:] > (1 + gap) * (1 + rotation.EPS))
        & np.logical_and.accumulate(np.isfinite(path[4:]))
    )
    return dict(
        symbols=symbols,
        crossed=first,
        fixed=days[above[0]] if len(above) else None,
        fixed_known=bool(len(above) or known),
        result="crossed" if first else "miss" if known else "unknown",
        worst=float(path[3:].min() - 1) if np.isfinite(path[3:]).all() else None,
        move=float(path[-1] - 1) if np.isfinite(path[-1]) else None,
    )


def observe(frames, marks, benchmark=None):
    """Reconstruct the old selections without any later frames. Never refill failures."""
    if len(frames) < rotation.WINDOW:
        return None
    board = rotation.report(frames)
    board["rule"] = "sw3-lead-1"
    board["stocks"] = stock_board(frames, marks, benchmark)
    board["review"] = follow(frames, marks, benchmark, HORIZON)
    board["quarter"] = follow(frames, marks, benchmark, QUARTER)
    if "phase_v1" in frames[-1].columns:
        for key, age in (("prior", 1), ("second", 2), ("third", 3)):
            board[key] = follow(frames, marks, benchmark, age)
        board["mature"] = follow(frames, marks, benchmark, MATURE)
    return board


def follow(frames, marks, benchmark, horizon):
    if len(frames) < rotation.WINDOW + horizon or len(marks) < horizon:
        return None
    old = rotation.report(frames[:-horizon])
    members = {}
    for symbol, code in (
        frames[-horizon - 1].select("symbol", "l3_code").sort("symbol").iter_rows()
    ):
        members.setdefault(code, []).append(symbol)
    quotes = [
        dict(f.select("symbol", "close").iter_rows())
        for f in frames[-horizon - 4 : -horizon]
    ]
    # Keep pricing original members even when they turn ST or switch sectors.
    quotes.extend(marks[-horizon:])
    days = [f["day"][0] for f in frames[-horizon:]]
    ratios = [marks[-1][s] / c for s, c in quotes[3].items() if c and marks[-1].get(s)]
    market = median(ratios) - 1 if ratios else None
    review = {"day": old["day"], "market": market}

    def score(symbols, path, gap):
        result = _score(symbols, days, path, gap)
        move = result["move"]
        result["excess"] = (
            move - market if market is not None and move is not None else None
        )
        return result

    stocks = stock_board(frames[:-horizon], marks[:-horizon], benchmark)
    if stocks is not None:
        for item in stocks["items"]:
            item.update(score([item["symbol"]], marks[-horizon - 4 :], item["gap"]))
        if "comparison_v1" in stocks:
            _track(stocks["items"], frames, marks, horizon)
            stocks["comparison_v1"] = _comparison(stocks["items"])
    review["stocks"] = stocks
    scores = {}
    for method in METHODS:
        review[method] = []
        for row in _top(old, method):
            code = row["code"]
            if code not in scores:
                scores[code] = score(members[code], quotes, row["gap"])
            review[method].append({**row, **scores[code]})
    return review


def read_index(files):
    """An optional benchmark cannot block industry observations."""
    files = [p for p in files if p.is_file()]
    if not files:
        return {}
    try:
        rows = (
            # Newer index partitions can include optional fields such as quote_ts.
            pl.scan_parquet(files, extra_columns="ignore")
            .filter(pl.col("symbol").is_in(["000985.CSI", "000985.SH"]))
            .select("date", "symbol", "close")
            .collect()
            .sort("date", "symbol")
        )
        if rows.select("date", "symbol").is_duplicated().any():
            return {}
        return {
            day.isoformat(): c
            for day, _, c in rows.unique("date", keep="first").iter_rows()
            if c and np.isfinite(c) and c > 0
        }
    except (OSError, pl.exceptions.PolarsError):
        return {}


def stock_board(frames, marks, benchmark):
    """Apply exactly the same point-in-time selector as the stock study."""
    if len(marks) < 14 or len(frames) < 13 or not benchmark:
        return None
    from . import stock_lead

    days = [f["day"][0] for f in frames[-13:]]
    if not all(d in benchmark for d in days):
        return None
    index = np.array([benchmark[d] for d in days])
    frame = frames[-1].sort("symbol").with_row_index("j")
    names = frame["symbol"].to_list()
    prices = np.array(
        [[mark.get(sym) for sym in names] for mark in marks[-14:]], dtype=float
    )
    groups = [rotation._snapshot(f) for f in frames[-8:]]
    counts, picks = stock_lead.candidates(frame, groups, prices, index)
    sectors = [{g["l3_code"]: g for g in f.iter_rows(named=True)} for f in groups]
    amounts = [dict(f.select("symbol", "amount").iter_rows()) for f in frames[-4:]]
    items = []
    for row in picks:
        if row["method"] != "both":
            continue
        j = row["j"]
        stock = frame.row(j, named=True)
        amounts4 = [f.get(row["symbol"]) for f in amounts]
        c = prices[:, j]
        lows = c[-13:-1]
        a = int(lows[:6].argmin())
        b = 6 + int(lows[6:].argmin())
        industry = [s[row["industry"]] for s in sectors]
        items.append(
            dict(
                symbol=row["symbol"],
                name=stock["name"],
                code=row["industry"],
                industry=stock["l3_name"],
                close=float(c[-1]),
                rs_divergence=True,
                rotation=True,
                avg_amount4=sum(amounts4) / 4
                if all(x is not None for x in amounts4)
                else None,
                r13=row["r13"],
                m10=stock["m10"],
                m24=stock["m24"],
                rps=stock["rps"],
                high=float(c[-5:-1].max()),
                gap=float(max(0, c[-5:-1].max() / c[-1] - 1)),
                low1_day=days[a],
                low2_day=days[b],
                price_change=float(lows[b] / lows[a] - 1),
                rs_change=float(lows[b] / lows[a] * index[a] / index[b] - 1),
                prior_excess13=industry[3]["excess13"],
                excess4=industry[-1]["excess4"],
                share4=sum(x["share"] for x in industry[4:]) / 4,
                prior_share4=sum(x["share"] for x in industry[:4]) / 4,
            )
        )
        if "phase_v1" in frame.columns:
            from .phase import unranked

            phase = unranked(stock.get("phase_v1"))
            run = (phase or {}).get("prior_runup")
            items[-1].update(
                rank=row["rank"],
                phase_v1=phase,
                skip_run=bool(run >= 1 - rotation.EPS)
                if run is not None and np.isfinite(run)
                else None,
            )
    result = dict(
        day=days[-1],
        rule="stock-lead-1",
        benchmark="000985",
        counts=counts,
        items=items,
    )

    if "phase_v1" in frame.columns:
        result["comparison_v1"] = _comparison(items)
    return result


LINES = ("fixed_c4", "fixed_h4", "rolling_c4", "rolling_h4")


def _valid(x):
    return x is not None and np.isfinite(x) and x > 0


def _at_quarter(steps, start, offset=0):
    """The first future observation has offset 1, the original close offset 0."""
    if len(steps) < offset + QUARTER:
        return None, None, "pending"
    end = steps[offset + QUARTER - 1]
    if not _valid(start) or not _valid(end["close"]):
        return None, end["day"], "unknown"
    return end["close"] / start - 1, end["day"], "ready"


def _next_test(bar, subsequent, line):
    low, close = subsequent.get("week_low"), subsequent["close"]
    v0, v1 = bar.get("week_volume"), subsequent.get("week_volume")
    ratio = v1 / v0 if _valid(v0) and _valid(v1) else None
    level = line * (1 + rotation.EPS)
    return dict(
        day=subsequent["day"],
        breakout_week=bar["day"],
        h4=line,
        low=low,
        close=close,
        held=bool(low <= level < close) if _valid(low) and _valid(close) else None,
        volume_ratio=ratio,
        shrinking=bool(ratio < 1) if ratio is not None else None,
    )


def _barrier(steps, field, anchor, rolling=False):
    """Only a completed week's close can confirm. Freeze its line for four more weeks."""
    state = "pending" if len(steps) < HORIZON else "miss"
    result = dict(
        line=anchor,
        state=state,
        hit=None,
        hit_close=None,
        lost=None,
        lost_close=None,
        next_test=None,
        return13=None,
        return13_day=None,
        return13_state=state,
    )
    for k, bar in enumerate(steps[:HORIZON]):
        line = bar.get(field) if rolling else anchor
        result["line"] = line if _valid(line) else None
        if not _valid(line) or not _valid(bar["close"]):
            result.update(state="unknown", return13_state="unknown")
            break
        if bar["close"] <= line * (1 + rotation.EPS):
            continue
        value, day, status = _at_quarter(steps, bar["close"], k + 1)
        result.update(
            hit=bar["day"],
            hit_close=bar["close"],
            state="crossed",
            return13=value,
            return13_day=day,
            return13_state=status,
        )
        following = steps[k + 1 : k + 1 + HORIZON]
        if field == "h4" and following:
            result["next_test"] = _next_test(bar, following[0], line)
        for later in following:
            if not _valid(later["close"]):
                result["state"] = "unknown"
                break
            if later["close"] <= line * (1 + rotation.EPS):
                result.update(
                    state="lost", lost=later["day"], lost_close=later["close"]
                )
                break
        else:
            if len(following) == HORIZON:
                result["state"] = "held"
        break
    return result


def _track(items, frames, marks, horizon):
    """Join by original symbol, including quotes for stocks no longer in the pool."""
    if not items:
        return
    names = [r["symbol"] for r in items]
    columns = ("symbol", "week_high", "week_low", "week_volume", "c4", "h4")
    history = []
    for frame, quotes in zip(
        frames[-horizon - 4 :], marks[-horizon - 4 :], strict=True
    ):
        selected = frame.select([f for f in columns if f in frame.columns]).filter(
            pl.col("symbol").is_in(names)
        )
        index = {r["symbol"]: r for r in selected.iter_rows(named=True)}
        history.append(
            {
                s: dict(index.get(s, {}), day=frame["day"][0], close=quotes.get(s))
                for s in names
            }
        )
    for item in items:
        bars = [h[item["symbol"]] for h in history]
        steps = bars[4:]
        for k, bar in enumerate(steps[:HORIZON]):
            # Rolling prices can still be known immediately after an ST status change.
            for field, price in (("c4", "close"), ("h4", "week_high")):
                if field not in bar:
                    values = [x.get(price) for x in bars[k : k + 4]]
                    bar[field] = max(values) if all(map(_valid, values)) else None
        value, day, status = _at_quarter(steps, item["close"])
        track = dict(
            origin=bars[3]["day"],
            age=horizon,
            hit_window=HORIZON,
            hit_through=steps[min(HORIZON, horizon) - 1]["day"],
            as_of=steps[-1]["day"],
            close=steps[-1]["close"],
            origin_return13=value,
            origin_return13_day=day,
            origin_return13_state=status,
        )
        phase = item.get("phase_v1") or {}
        for name in LINES:
            mode, field = name.split("_")
            anchor = phase.get(field, bars[3].get(field))
            if field == "c4" and anchor is None:
                anchor = item["high"]
            track[name] = _barrier(steps, field, anchor, mode == "rolling")
        item["track_v1"] = track


def _stats(items):
    moves = [r["move"] for r in items if r.get("move") is not None]
    worst = [r["worst"] for r in items if r.get("worst") is not None]
    pending = sum("move" not in r for r in items)
    stats = dict(
        n=len(items),
        valid=len(moves),
        missing=len(items) - len(moves) - pending,
        pending=pending,
        mean=sum(moves) / len(moves) if moves else None,
        median=median(moves) if moves else None,
        winners=sum(x > 0 for x in moves),
        worst_valid=len(worst),
        worst=sum(worst) / len(worst) if worst else None,
    )
    for name in LINES:
        rows = [r["track_v1"][name] for r in items if "track_v1" in r]
        hits = [r for r in rows if r["hit"]]
        observed = [r["return13"] for r in hits if r["return13"] is not None]
        stats[name] = dict(
            hits=len(hits),
            known=len(hits) + sum(r["state"] == "miss" for r in rows),
            lost=sum(r["state"] == "lost" for r in hits),
            held=sum(r["state"] == "held" for r in hits),
            pending=len(items) - len(rows) + sum(r["state"] == "pending" for r in rows),
            unknown=sum(r["state"] == "unknown" and not r["hit"] for r in rows),
            return13_n=len(observed),
            return13_mean=sum(observed) / len(observed) if observed else None,
            return13_pending=sum(r["return13_state"] == "pending" for r in hits),
            return13_missing=sum(r["return13_state"] == "unknown" for r in hits),
        )
    return stats


def _comparison(items):
    """Filtering is a second view. The original slots never refill."""
    kept = [r for r in items if r["skip_run"] is not True]
    full = _stats(items)
    filtered = _stats(kept)
    return dict(
        all=full,
        skip_run=filtered,
        omitted=len(items) - len(kept),
        unknown=sum(r["skip_run"] is None for r in items),
        missed_winners=full["winners"] - filtered["winners"],
    )
