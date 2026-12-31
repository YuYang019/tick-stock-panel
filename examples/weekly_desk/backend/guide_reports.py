"""Optional, dated operating facts. Never use a latest-only summary to fill a gap."""

from datetime import date, timedelta
from math import isfinite

from fastapi import HTTPException
import polars as pl

from . import extension, supply_reports

_TABLES = {
    "income": (
        "利润表",
        {"revenue": "营业收入", "net_income_attributable": "归母净利润"},
    ),
    "cash_flow": ("现金流量表", {"net_operating_cash_flow": "经营现金流净额"}),
}


def _value(v):
    return float(v) if type(v) in (int, float) and isfinite(v) else None


def _stamp(paths):
    return extension._stamp([p for p in paths.values() if p.is_file()])


def _facts(path, symbol, table, cutoff, fields):
    # The host owns the canonical selection rule. Pre-0.5.4 hosts may lack the
    # selector and conflicting versions must not be resolved by row order.
    try:
        from app.services.financial_versions import (
            report_day,
            select_reports,
            ReportConflictError,
        )
    except ImportError:
        return [], "宿主缺少公告选版能力"
    if not path.is_file():
        return [], "本地未同步"
    frame = pl.scan_parquet(path)
    schema = frame.collect_schema()
    if not {"symbol", "period_end", "announce_date"} <= set(schema):
        return [], "缺报告期或公告日"
    allowed = {k for k in fields if k in schema and schema[k].is_numeric()}
    if not allowed:
        return [], "缺可用经营字段"
    rows = (
        frame.filter(pl.col("symbol") == symbol)
        .filter(report_day("announce_date") >= report_day("period_end"))
        .filter(report_day("announce_date") <= cutoff)
        .collect()
    )
    if rows.is_empty():
        return [], "截止前没有可用披露"
    try:
        series = select_reports(rows, symbol, table, 8, as_of=cutoff)
    except ReportConflictError:
        return [], "最新公告版本冲突，需核对原文"
    if series.is_empty():
        return [], "无可核报告期"
    series = series.with_columns(report_day("period_end").alias("_end"))
    by_day = {r["_end"]: r for r in series.iter_rows(named=True)}
    day = max(by_day)
    row = by_day[day]
    try:
        last = by_day.get(day.replace(year=day.year - 1))
    except ValueError:
        last = None
    result = []
    missing = []
    for key, label in fields.items():
        value = _value(row.get(key))
        if value is None:
            missing.append(label)
            continue
        previous = _value(last.get(key)) if last else None
        yoy = value / previous - 1 if previous and previous > 0 else None
        result.append(
            dict(
                metric=key,
                label=label,
                table=table,
                period=str(day),
                published=row["selected_announce_date"],
                revised=bool(row["restated"]),
                current=value,
                previous=previous,
                previous_published=last["selected_announce_date"] if last else None,
                previous_revised=bool(last and last["restated"]),
                yoy=yoy if yoy is not None and isfinite(yoy) else None,
            )
        )
    return result, ("缺" + "、".join(missing)) if missing else ""


def read(view, symbol):
    if symbol not in view.stocks:
        raise HTTPException(404, "当周股票池无此标的")
    paths = {k: view.root / "financials" / k / "part.parquet" for k in _TABLES}
    stamp = _stamp(paths)
    cutoff = date.fromisoformat(view.day) - timedelta(days=1)
    result = []
    gaps = []
    for k, (name, fields) in _TABLES.items():
        try:
            rows, gap = _facts(paths[k], symbol, k, cutoff, fields)
        except (pl.exceptions.PolarsError, OSError, ValueError, TypeError, KeyError):
            rows, gap = [], "资料暂不可核对"
        result.extend(rows)
        if gap:
            gaps.append(name + " · " + gap)
    reaction = supply_reports.reaction(view, symbol, result, cutoff)
    if stamp != _stamp(paths):
        raise HTTPException(409, "财报已更新，请重新核对")
    return dict(
        day=view.day,
        source_id=view.source,
        symbol=symbol,
        through=str(cutoff),
        ready=bool(result),
        rows=result,
        missing=gaps,
        reaction=reaction,
    )
