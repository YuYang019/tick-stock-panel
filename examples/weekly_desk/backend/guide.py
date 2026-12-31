"""Internal weekly decision aids. Inputs are public prices and dated reports only."""

from datetime import date
from typing import Literal

from fastapi import Depends, HTTPException, Query

from . import advice

Topic = Literal[
    "feedback",
    "rotation",
    "paths",
    "similar",
    "batch",
    "reports",
    "watch",
    "radar",
    "response",
]


def project(view, topic, source_id, symbol=None, origin=None, industry=None):
    if source_id != view.source:
        raise HTTPException(409, "行情版本发生变化，请重新扫描")
    needs_stock = topic in ("paths", "similar", "reports", "response")
    if needs_stock != bool(symbol) or (topic != "batch" and (origin or industry)):
        raise HTTPException(422, "请核对股票和原始批次")
    if needs_stock and symbol not in view.stocks:
        raise HTTPException(404, "该周股票池无此标的")
    if topic == "batch":
        from . import guide_cohort

        data = guide_cohort.read(view, origin, industry)
    elif topic == "watch":
        from . import guide_watch

        data = guide_watch.read(view)
    elif topic in ("radar", "response"):
        from . import supply

        data = supply.read(view, symbol)
    elif topic == "paths":
        from . import guide_paths

        data = guide_paths.read(view, symbol)
    elif topic == "rotation":
        from . import guide_rotation

        data = guide_rotation.read(view)
    elif topic == "reports":
        from . import guide_reports

        data = guide_reports.read(view, symbol)
    else:
        from . import guide_outcomes

        data = (
            guide_outcomes.market(view)
            if topic == "feedback"
            else guide_outcomes.similar(view, symbol)
        )
    if (
        data.get("day") != view.day
        or data.get("source_id") != view.source
        or (needs_stock and data.get("symbol") != symbol)
    ):
        raise HTTPException(409, "日期、标的或行情版本不一致，请重新核对")
    return view.reply(topic=topic, guide=data)


def register(internal, view):
    @internal.get("/guide", include_in_schema=False)
    def read_guide(
        topic: Topic,
        source_id: str = Query(min_length=1, max_length=128),
        symbol: advice.Symbol | None = None,
        origin: date | None = None,
        industry: str | None = Query(None, min_length=1, max_length=80),
        v=Depends(view),
    ):
        return project(v, topic, source_id, symbol, origin, industry)
