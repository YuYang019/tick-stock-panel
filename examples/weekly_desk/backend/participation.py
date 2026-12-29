"""Read-only default simulator evidence. Never used for ordering an account."""

from math import isfinite

from . import risk


def project(state, candidates, stocks):
    """Ranked breakouts already passed the trend shape and dated membership.

    Preserve the validation engine's stable order, including candidates outside
    the general research pool. Suspensions, opening limits and account space
    belong to later checks. No next open is known at this week's close.
    """
    ranked = sorted(
        (r for r in candidates if r.get("trend_rank")),
        key=lambda r: r["trend_rank"],
    )
    result = dict(state=state, raw=len(ranked), eligible=[], missing=[])
    if state not in ("up", "transition", "dry", "down", "side"):
        result["eligible"] = None
    elif state == "up":
        for entry in ranked:
            symbol = entry["symbol"]
            row = stocks.get(symbol, {})
            price, ten, thirty, gain = (
                row.get(k) for k in ("close", "m10", "m30", "r13")
            )
            if (
                not all(
                    x is not None and isfinite(x) and x > 0
                    for x in (price, ten, thirty)
                )
                or gain is None
                or not isfinite(gain)
                or row.get("danger") is None
            ):
                result["missing"].append(symbol)
                continue
            eligible, _ = risk.trend_limits(price, ten, thirty, row["danger"], gain)
            if eligible:
                result["eligible"].append(symbol)
    return result


def changes(close, high, active, rps, markets, eligible):
    """Describe transitions of the existing public gate, never a fill or personal order.

    Require both adjacent observations. A missing earlier week can certify a new
    crossing, but cannot certify a first crossing in the five-week window.
    """
    import numpy as np

    n, size = close.shape
    result = [None] * size
    # lifecycle.events starts at zero-based week 35. Earlier zeroes are
    # warm-up, not observed weeks without an eligible breakout.
    if n < 37 or len(markets) != n:
        return result
    known = []
    for i in range(n - 5, n):
        prices = close[i - 29 : i + 1]
        barrier = high[i - 4 : i]
        known.append(
            (i >= 35)
            & active[i]
            & np.isfinite(rps[i])
            & (np.isfinite(prices) & (prices > 0)).all(axis=0)
            & (np.isfinite(barrier) & (barrier > 0)).all(axis=0)
            & (markets[i] in ("up", "side", "transition", "down", "dry"))
        )
    for j in np.flatnonzero(known[-1] & known[-2] & (eligible[-1] != eligible[-2])):
        if not eligible[-1, j]:
            result[j] = "lost" if markets[-1] == "up" else "paused"
        elif close[-2, j] / close[-15, j] - 1 > 0.50:
            result[j] = "cooled"
        elif any(
            g[j] and e[j] for g, e in zip(known[:3], eligible[-5:-2], strict=True)
        ):
            result[j] = "again"
        else:
            result[j] = "first" if all(g[j] for g in known[:3]) else "new"
    return result
