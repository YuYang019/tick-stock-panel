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
