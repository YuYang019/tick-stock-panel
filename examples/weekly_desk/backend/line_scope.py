"""Weekly discovery inputs. All names, samples, levels and leaders stop at Friday."""

from collections import defaultdict
import logging
import re
from statistics import median

from fastapi import HTTPException
import numpy as np
import polars as pl

from . import extension

MINIMUM = 10

# Exclude outcome-defined and style buckets, not industries or themes.
_style = re.compile(
    r"昨日|涨停|跌停|首板|连板|多板|龙虎榜|新高|新低|换手率|长上影|反转股|"
    r"热股|超跌股|趋势股|题材股|强势股|活跃股|破净|高股息|红利指数|融资融券|重仓|高送转|"
    r"风格|指数|成份股|沪股通|深股通|市盈率|市净率|次新股|季报|年报|预增|扭亏|"
    r"百元股|大盘股|小盘股|股东户数|央企背景|AH股|MSCI|红利|券商金股|权重股|中特估|"
    r"价值股|[大中小]盘价值|行业龙头|超级品牌|低价股|高价股|破发|股东|增持|减持|回购|"
    r"基金[增减]仓|社保新进|持股|机构重仓|高送转|沪深|中证|上证|深证|北证|富时|^HS\d|ETF"
)


def style(name):
    return bool(_style.search(name))


def _groups(view, keys):
    groups = defaultdict(set)
    for code in keys:
        industry = view.stocks[code].get("l3_name")
        if industry:
            groups["三级行业", industry].add(code)
        for name in view.concepts_for(code) or ():
            if not style(name):
                groups["概念", name].add(code)
    return groups


def _clean(n):
    return float(n) if np.isfinite(n) and n > 0 else None


def _members(view, frames, weeks):
    axis = pl.DataFrame({"symbol": sorted(view.stocks)})
    c, _, _, raw, h, amt = extension.price_arrays(
        weeks, axis, barrier=True, include_amount=True
    )
    c = np.where(c > 0, c, np.nan)
    with np.errstate(all="ignore"):
        prior = amt[-8:-4].sum(0)
        recent = amt[-4:].sum(0)
        highest = h[-13:].max(0)
        peak = c[-13:].max(0)
        gain = c[-1] / c[-5] - 1
        means = np.stack([c[i - 10 : i].mean(0) for i in range(len(c) - 4, len(c) + 1)])
    rows = {}
    for j, k in enumerate(axis["symbol"]):
        f = frames[-1]["facts"].get(k)
        if (
            not f
            or f["gain13"] is None
            or not np.isfinite(gain[j])
            or not _clean(raw[-1, j])
        ):
            continue
        q = float(c[-1, j])
        rows[k] = dict(
            last=q,
            series=c[:, j].tolist() if np.isfinite(c[:, j]).all() else [],
            raw=float(raw[-1, j]),
            ma=_clean(means[-1, j]),
            high=_clean(highest[j]),
            recent=_clean(recent[j]),
            prior=_clean(prior[j]),
            gain=float(gain[j]),
            quarter=f["gain13"],
            peak=bool(q >= peak[j]),
            lead=bool(
                f["leader"] and f["gain13"] > 0 and gain[j] > 0 and q > means[-1, j]
            ),
            streak=sum(
                x["facts"].get(k, {}).get("leader") is True for x in frames[-4:]
            ),
            power=f["power"],
            industry=f["industry"],
            width=[
                None if not np.isfinite(v) or not np.isfinite(m) else int(v > m)
                for v, m in zip(c[-5:, j], means[:, j], strict=True)
            ],
        )
    return rows


def _amount(rows, field):
    return sum(r[field] or 0 for r in rows)


def leader_order(rows, k):
    r = rows[k]
    return (not r["peak"], -r["streak"], -r["power"], -(r["recent"] or 0), k)


def select(groups, rows, base, total):
    result = []
    for (kind, name), codes in sorted(groups.items()):
        keys = sorted(codes)
        n = len(keys)
        if n < MINIMUM:
            continue
        items = [rows[k] for k in keys]
        valid = sum(r["ma"] is not None for r in items)
        if valid < n * 0.8:
            continue
        trend = sum(r["width"][-1] or 0 for r in items)
        four = median(r["gain"] for r in items)
        weak = (
            four < 0
            and median(r["quarter"] for r in items) < -0.2
            and 4 * trend < valid
        )
        if not weak and (
            2 * trend <= valid or sum(r["gain"] > 0 for r in items) * 2 <= n
        ):
            continue
        ok = all(sum(bool(r[f]) for r in items) >= 0.9 * n for f in ("prior", "recent"))
        amount = _amount(items, "recent")
        share = amount / total if ok and total else None
        if not weak and (
            not share or not base or share <= _amount(items, "prior") / base
        ):
            continue
        leaders = sorted(
            (k for k in keys if rows[k]["lead"]), key=lambda k: leader_order(rows, k)
        )
        result.append(
            dict(
                name=name, kind=kind, keys=keys, leaders=leaders, weak=weak, share=share
            )
        )
    # Keep a bounded comparison set of the steepest 13-week declines. It is
    # chosen at the close, never by the size of a subsequent bounce.
    falling = sorted(
        (g for g in result if g["weak"]),
        key=lambda g: median(rows[k]["quarter"] for k in g["keys"]),
    )
    return [g for g in result if not g["weak"]] + falling[:24]


def freeze(view, frames):
    """Optional overlay. The regular board remains accessible without turnover."""
    if not hasattr(view, "snap") or not frames:
        return None
    try:
        weeks = extension.calendar(view.root, view.cut, count=26)
        if weeks[-1][-1][0].isoformat() != view.day:
            return None
        rows = _members(view, frames, weeks)
        base = _amount(rows.values(), "prior")
        total = _amount(rows.values(), "recent")
        if not total or not base:
            return None
        groups = select(_groups(view, rows), rows, base, total)
        focus = {k for group in groups if not group["weak"] for k in group["leaders"]}
        caution = frames[-1]["cycles"]
        flagged = {
            k: rows[k]["industry"]
            for k in sorted(focus)
            if caution.get(rows[k]["industry"], {}).get("caution")
        }
        used = sorted({k for group in groups for k in group["keys"]})
        return dict(
            day=view.day,
            concept_day=view.concepts and view.concepts["day"],
            weeks=[week[-1][0].isoformat() for week in weeks[-5:]],
            sessions=sum(len(a) for a in weeks[-4:]),
            total=total,
            universe=sorted(rows),
            groups=groups,
            rows={k: rows[k] for k in used},
            flagged=flagged,
        )
    except (
        OSError,
        KeyError,
        TypeError,
        ValueError,
        pl.exceptions.PolarsError,
        HTTPException,
    ):
        logging.getLogger(__name__).warning(
            "细分主线资料不足，沿用行业榜", exc_info=True
        )
        return None


def retained(value, day, compact):
    """Discard malformed optional data without losing the old price cohort."""
    if not value:
        return None
    try:
        if (
            value["day"] != day
            or value["weeks"][-1] != day
            or len(value["weeks"]) != 5
            or any(d > day for d in value["weeks"])
            or (value["concept_day"] and value["concept_day"] > day)
            or not value["total"] > 0
            or not value["sessions"] > 0
            or not isinstance(value["universe"], list)
            or not isinstance(value["flagged"], dict)
        ):
            return None
        rows = value["rows"]
        if not isinstance(rows, dict) or not isinstance(value["groups"], list):
            return None
        leaders = set()
        for g in value["groups"]:
            codes = set(g["keys"])
            if (
                len(codes) < MINIMUM
                or len(codes) != len(g["keys"])
                or not codes.issubset(rows)
                or not isinstance(g["name"], str)
                or not isinstance(g["weak"], bool)
                or not isinstance(g["kind"], str)
                or not isinstance(g["leaders"], list)
                or not codes.issuperset(g["leaders"])
            ):
                return None
            leaders.update(g["leaders"])
        if not leaders.issuperset(value["flagged"]):
            return None
        for k, r in rows.items():
            if (
                not re.fullmatch(r"[0-9]{6}\.(SH|SZ|BJ)", k)
                or not {
                    "raw",
                    "ma",
                    "last",
                    "high",
                    "recent",
                    "gain",
                    "lead",
                    "width",
                    "streak",
                }
                <= r.keys()
                or not r["raw"] > 0
                or not r["last"] > 0
                or len(r["width"]) != 5
            ):
                return None
        if not compact:
            return value
        # Keep the journal complete on disk. The long-lived cache only needs
        # original leaders for older cohorts, not every constituent's chart.
        return dict(
            day=day,
            flagged=value["flagged"],
            groups=[
                {k: g[k] for k in ("name", "kind", "weak", "leaders")}
                for g in value["groups"]
            ],
            rows={k: {a: rows[k][a] for a in ("raw", "last", "high")} for k in leaders},
        )
    except (KeyError, TypeError, IndexError, ValueError, AttributeError):
        return None
