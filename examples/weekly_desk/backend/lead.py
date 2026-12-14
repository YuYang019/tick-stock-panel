"""Keep the watch board and the four-week review on different clocks."""

from statistics import median

import numpy as np
import polars as pl

from . import rotation

HORIZON = 4
QUARTER = 13
WINDOW = rotation.WINDOW + QUARTER
METHODS = ("strength", "both", "divergence", "rotation")


def _top(board, method):
    if method == "strength":
        return board["strength"]
    return [item for item in board["items"] if item["route"] in (method, "both")][:3]


def _score(symbols, days, quotes, gap):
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
            pl.scan_parquet(files)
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
    return dict(
        day=days[-1],
        rule="stock-lead-1",
        benchmark="000985",
        counts=counts,
        items=items,
    )
