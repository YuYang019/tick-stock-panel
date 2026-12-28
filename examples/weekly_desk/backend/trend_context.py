"""Optional, account-independent evidence for the original ranked trend candidates."""

from collections import Counter
from statistics import fmean

import numpy as np
import polars as pl
from fastapi import HTTPException

from . import market, risk

VERSION = "trend-context-v1"
WINDOW = 37  # 13 prior market decisions, each based on 24 completed trading weeks.
LOOKBACK = 26
_DATA_ERRORS = (
    HTTPException,
    KeyError,
    ValueError,
    OSError,
    ArithmeticError,
    pl.exceptions.PolarsError,
)


def breadth(rows):
    """Both denominators exclude the stock, including its own contribution to breadth."""
    from .extension import above

    valid = {
        r["symbol"]: r
        for r in rows
        if r.get("close") is not None and r.get("m10") is not None
    }
    high = {s for s, r in valid.items() if above(r["close"], r["m10"])}
    counts = Counter(r.get("l3_code") for r in valid.values())
    strong = Counter(valid[s].get("l3_code") for s in high)
    result = {}
    for s, r in valid.items():
        group = r.get("l3_code")
        peers = counts[group] - 1 if group else 0
        up = strong[group] - (s in high) if group else None
        n = len(valid) - 1
        market_up = len(high) - (s in high)
        result[s] = dict(
            code=group,
            name=r.get("l3_name"),
            valid_peers=peers,
            above_ma10=up,
            market_share=market_up / n if n else None,
            stronger=up * n > peers * market_up if peers >= 5 else None,
        )
    return result


def relative_lead(close, index, days):
    """The observation week cannot confirm its own lead."""
    from .extension import above

    if index is None:
        return dict(seen=None, day=None)
    ratio = close / index
    complete = True
    for i in range(len(days) - 5, len(days) - 1):
        if i < LOOKBACK or not np.isfinite(ratio[i - LOOKBACK : i + 1]).all():
            complete = False
            continue
        if above(ratio[i], ratio[i - LOOKBACK : i].max()) and not above(
            close[i], close[i - LOOKBACK : i].max()
        ):
            return dict(seen=True, day=days[i])
    return dict(seen=False if complete else None, day=None)


def reentry(previous, close, means, days, *, history_complete=True):
    if not previous:
        return dict(seen=False if history_complete else None, prior_day=None)
    last = previous[-1]
    interval = range(last + 1, len(days) - 1)
    complete = all(np.isfinite(means[i]) and np.isfinite(close[i]) for i in interval)
    lost = next((i for i in interval if close[i] < means[i] * (1 - 1e-12)), None)
    if lost is None:
        return dict(seen=False if complete else None, prior_day=days[last])
    return dict(
        seen=True,
        prior_day=days[last],
        first_observed_break=days[lost],
        break_close=float(close[lost]),
        break_ma10=float(means[lost]),
        current_day=days[-1],
        complete=complete,
    )


def early(previous, states, days, *, since=0):
    turn = None if states is None else states[-1] == "up" and states[-2] != "up"
    first = None
    seen = None
    if turn:
        start = len(days) - 1
        while start > len(days) - 14 and states[start - 1] != "up":
            start -= 1
        first = next((i for i in previous if i >= start), None)
        if first is not None or since <= start:
            seen = first is not None
    return dict(
        on_turn=turn,
        recorded=seen,
        day=days[first] if first is not None else None,
        state=states[first] if first is not None else None,
    )


def _benchmark(root, weeks, state):
    if len(weeks) < WINDOW or state == "missing":
        return None, None
    try:
        daily = market._daily(root, weeks[:-24]) | market._daily(root, weeks[-24:])
        index = np.array([daily[w[-1][0]][0] for w in weeks])
        volume = [fmean(daily[d][1] for d, _ in w) for w in weeks]
        states = [None] * 23
        for end in range(24, len(weeks) + 1):
            states.append(
                market.classify_window(index[end - 24 : end], volume[end - 24 : end])[
                    "state"
                ]
            )
        if states[-1] != state:
            return None, None
        return index, states
    except _DATA_ERRORS:
        # Missing older index data must not suppress stock-only re-entry evidence.
        return None, None


def project(root, weeks, board, rows, recent):
    from . import extension, participation, swing

    by_symbol = {r["symbol"]: r for r in rows}
    base = dict(
        trend_check=participation.project(
            board["market"]["state"], board["candidates"], by_symbol
        ),
        version=VERSION,
        day=board["day"],
        source_id=board["source_id"],
        selection_revision=board["revision"],
        watch_only=True,
        changes_order=False,
        trade_action=None,
    )
    weeks = weeks[-WINDOW:]
    days = [w[-1][0].isoformat() for w in weeks]
    symbols = [r["symbol"] for r in board["candidates"] if r["trend_rank"]]
    result = {}
    try:
        industries = breadth(rows)
        if symbols:
            close = next(
                iter(extension.price_arrays(weeks, pl.DataFrame({"symbol": symbols})))
            )
            means = risk.aligned_mean(close, 10)
        index, states = _benchmark(root, weeks, board["market"]["state"])
        offset = len(days) - len(recent)
        if (
            not recent
            or [day for day, _ in recent] != days[offset:]
            or set(symbols) != recent[-1][1]
        ):
            raise ValueError("unaligned trend history")
        history = list(recent)[:-1]
        for j, symbol in enumerate(symbols):
            stock = by_symbol[symbol]
            if not np.isclose(close[-1, j], stock["close"]) or not np.isclose(
                means[-1, j], stock["m10"]
            ):
                raise ValueError("unaligned trend prices")
            prev = [
                i for i, (_, members) in enumerate(history, offset) if symbol in members
            ]
            result[symbol] = dict(
                reentry=reentry(
                    prev,
                    close[:, j],
                    means[:, j],
                    days,
                    history_complete=len(history) == LOOKBACK,
                ),
                early=early(prev, states, days, since=offset),
                industry=industries[symbol],
                rs_lead=relative_lead(close[:, j], index, days),
                existing_return_watch=stock.get("return_watch"),
            )
    except _DATA_ERRORS:
        return dict(
            base, ready=False, rows={}, reason="趋势线索不完整，原名单仍可查阅。"
        )
    data = dict(base, ready=True, rows=result)
    return dict(data, revision=swing._digest(data))
