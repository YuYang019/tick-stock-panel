"""Offline audit of archived swing-v1 lists. All ratios use one weekly close panel."""

import argparse
import csv
import hashlib
import json
import math
from collections import defaultdict
from datetime import date
from pathlib import Path

import numpy as np
import polars as pl
from fastapi import HTTPException

HORIZON = 26
METHODS = ("picks", "cap_picks", "trend", "random3")
FIELDS = (
    "day",
    "state",
    "through",
    "method",
    "n",
    "before",
    "risk",
    "neither",
    "end",
    "missing",
    "week_hit",
)


def read_board(path):
    stamp = path.parent.name
    obj = json.loads(path.read_bytes())
    digest = obj.pop("revision", None)
    actual = hashlib.sha256(
        json.dumps(obj, sort_keys=True, allow_nan=False).encode()
    ).hexdigest()
    if digest != actual or digest != path.stem:
        raise ValueError(f"{stamp} 归档 SHA-256 或文件名不匹配")
    if (
        obj["version"] != "swing-v1"
        or obj.get("ready", True) is not True
        or obj["day"] != stamp
        or obj["market"]["day"] != stamp
    ):
        raise ValueError(f"{stamp} 版本、就绪状态或市场日期不匹配")
    ranks = {r["symbol"]: r["trend_rank"] for r in obj["candidates"]}
    if len(ranks) != len(obj["candidates"]) or any(
        not isinstance(s, str)
        or not s
        or (rank is not None and (type(rank) is not int or rank < 1))
        for s, rank in ranks.items()
    ):
        raise ValueError(f"{stamp} 候选代码或趋势名次异常")
    trend = [s for s, rank in ranks.items() if rank is not None]
    for method in ("picks", "cap_picks"):
        names = obj[method]
        if (
            not isinstance(names, list)
            or len(names) > 3
            or len(names) != len(set(names))
            or not set(names).issubset(trend)
        ):
            raise ValueError(f"{stamp} {method} 必须是趋势池内最多三只不同股票")
    return dict(
        day=stamp,
        state=obj["market"]["state"],
        revision=digest,
        trend=trend,
        picks=obj["picks"],
        cap_picks=obj["cap_picks"],
    )


def boards(archive, cut, revisions):
    chosen = {}
    for arg in revisions:
        stamp, _, digest = arg.partition("=")
        if stamp in chosen or not digest:
            raise ValueError(f"--revision 参数重复或错误 {arg}")
        chosen[stamp] = digest
    groups = defaultdict(list)
    for path in sorted(archive.glob("????-??-??/*.json")):
        stamp = path.parent.name
        if date.fromisoformat(stamp) <= cut:
            groups[stamp].append(path)
    result = []
    for stamp, paths in groups.items():
        if stamp in chosen:
            rev = chosen.pop(stamp)
            paths = [p for p in paths if p.stem == rev]
        if len(paths) != 1:
            raise ValueError(
                f"{stamp} 版本不唯一或不存在，请显式指定 --revision {stamp}=SHA256"
            )
        result.append(read_board(paths[0]))
    if chosen or not result:
        raise ValueError("未找到截止日内的对应归档或指定版本")
    return result


def prices(data, records, cut):
    from examples.weekly_desk.backend import extension

    groups = defaultdict(list)
    first = date.fromisoformat(records[0]["day"])
    for path in sorted((data / "kline_daily_enriched").glob("date=*/part.parquet")):
        d = date.fromisoformat(path.parent.name[5:])
        if first <= d <= cut:
            groups[d.isocalendar()[:2]].append((d, path))
    weeks = list(groups.values())
    if not weeks:
        raise ValueError("没有相应交易日线")
    ends = [w[-1][0].isoformat() for w in weeks]
    refs = [w[-1][1] for w in weeks]
    p0 = data / "research/p0/current.json"
    if p0.exists():
        refs.append(p0)
    stamp_before = extension._stamp(refs)
    paths = extension.archive_paths(data, ends[-1].replace("-", ""))
    extension.check_dates(data, paths, weeks, cut)
    if missing := {r["day"] for r in records}.difference(ends):
        raise ValueError(f"归档日期不是有效交易周末 {sorted(missing)}")

    # Re-read BOTH the signal close and future closes from these adjusted files.
    # Archive initial_close can refer to another date and adjustment vintage.
    index = {
        s: j for j, s in enumerate(sorted({s for r in records for s in r["trend"]}))
    }
    close = np.full((len(ends), len(index)), np.nan)
    for i, w in enumerate(weeks):
        stamp, path = w[-1]
        bars = pl.read_parquet(path, columns=["date", "symbol", "volume", "close"])
        if (
            not len(bars)
            or bars["date"].null_count()
            or not (bars["date"].cast(pl.Date) == stamp).all()
            or bars["symbol"].n_unique() != len(bars)
        ):
            raise ValueError(f"{stamp} 周末分区缺失、日期不符或代码重复")
        valid = bars.filter(
            pl.col("volume").is_finite(),
            pl.col("volume") > 0,
            pl.col("close").is_finite(),
            pl.col("close") > 0,
        )
        for s, price in valid.select("symbol", "close").iter_rows():
            if s in index:
                close[i, index[s]] = price
    if extension._stamp(refs) != stamp_before:
        raise ValueError("复核期间行情或 P0 版本已改变，请重试")
    fingerprint = hashlib.sha256(json.dumps([ends, list(index)]).encode())
    fingerprint.update(close.astype("<f8", copy=False).tobytes())
    return ends, index, close, fingerprint.hexdigest(), bool(paths)


def events(record, i, ends, index, close):
    """Only called once all 26 future market weeks have elapsed."""
    start = close[i, [index[s] for s in record["trend"]]]
    if not np.isfinite(start).all():
        raise ValueError(f"{record['day']} 缺少信号周收，不能核对原名单")
    future = close[i + 1 : i + 1 + HORIZON, [index[s] for s in record["trend"]]]
    if future.shape[0] != HORIZON:
        raise ValueError("未到期")
    ratio = future / start
    up, down = ratio >= 1.5 - 1e-10, ratio <= 0.8 + 1e-10
    missing = np.isnan(ratio).sum(axis=0)
    for j, s in enumerate(record["trend"]):
        u = ends[i + 1 + up[:, j].argmax()] if up[:, j].any() else ""
        d = ends[i + 1 + down[:, j].argmax()] if down[:, j].any() else ""
        outcome = "before" if u and (not d or u < d) else "risk" if d else "neither"
        yield dict(
            day=record["day"],
            symbol=s,
            base=start[j],
            picks=int(s in record["picks"]),
            cap_picks=int(s in record["cap_picks"]),
            up_day=u,
            down_day=d,
            outcome=outcome,
            end=int(up[-1, j]),
            missing=int(missing[j]),
        )


def weekly(record, through, items):
    for method in METHODS:
        pool = (
            items if method in ("trend", "random3") else [r for r in items if r[method]]
        )
        n = len(pool)
        counts = {
            k: sum(r["outcome"] == k for r in pool)
            for k in ("before", "risk", "neither")
        }
        counts.update(
            end=sum(r["end"] for r in pool), missing=sum(r["missing"] > 0 for r in pool)
        )
        hit = int(counts["before"] > 0)
        if method == "random3":
            # Exact expectation for a uniform sample without replacement, including thin weeks.
            k = min(n, 3)
            hit = 1 - math.comb(n - counts["before"], k) / math.comb(n, k)
            counts = {key: x * k / n if n else 0 for key, x in counts.items()}
            n = k
        yield dict(
            day=record["day"],
            state=record["state"],
            through=through,
            method=method,
            n=n,
            week_hit=hit,
            **counts,
        )


def summarize(rows):
    result = {}
    for method in METHODS:
        group = [r for r in rows if r["method"] == method]
        totals = {key: sum(r[key] for r in group) for key in FIELDS[4:]}
        n = totals["n"]
        result[method] = dict(
            weeks=len(group),
            **totals,
            week_rate=totals["week_hit"] / len(group) if group else None,
            stock_rate=totals["before"] / n if n else None,
            risk_rate=totals["risk"] / n if n else None,
            end_rate=totals["end"] / n if n else None,
        )
    return result


def run(data, out, as_of=None, archive=None, revisions=()):
    from examples.weekly_desk.backend import extension

    archive = archive or data / "research/weekly-swing"
    if out.resolve().is_relative_to(archive.resolve()):
        raise ValueError("输出目录不能写入归档")
    cut = extension.complete_friday(as_of)
    records = boards(archive, cut, revisions)
    ends, index, close, fingerprint, checked = prices(data, records, cut)
    versions = {r["day"]: r["revision"] for r in records}
    pending, rows = [], []
    out.mkdir(parents=True, exist_ok=True)
    with (out / "events.csv").open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(
            f,
            fieldnames=(
                "day",
                "symbol",
                "base",
                "picks",
                "cap_picks",
                "up_day",
                "down_day",
                "outcome",
                "end",
                "missing",
            ),
        )
        writer.writeheader()
        for r in records:
            i = ends.index(r["day"])
            if i + HORIZON >= len(ends):
                pending.append(r["day"])
                continue
            items = list(events(r, i, ends, index, close))
            writer.writerows(items)
            rows.extend(weekly(r, ends[i + HORIZON], items))
    with (out / "weekly.csv").open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=FIELDS)
        writer.writeheader()
        writer.writerows(rows)
    report = dict(
        version="swing-v1",
        cutoff=cut.isoformat(),
        latest_close=ends[-1],
        horizon=HORIZON,
        calendar="P0" if checked else "observed_partitions_only",
        prices_sha256=fingerprint,
        revisions=versions,
        unarchived_matured=[d for d in ends[:-HORIZON] if d not in versions],
        matured=len(records) - len(pending),
        pending=pending,
        summary=summarize(rows),
        by_state={
            state: summarize([r for r in rows if r["state"] == state])
            for state in sorted({r["state"] for r in rows})
        },
    )
    (out / "review.json").write_text(
        json.dumps(report, ensure_ascii=False, allow_nan=False, indent=2) + "\n",
        encoding="utf-8",
    )
    return report


def main():
    parser = argparse.ArgumentParser(
        description="只读复核 swing-v1 归档。信号周后满 26 个交易周才评分。以信号周收为基准，首次周收涨幅达 50% 且此前周收未跌 20% 即命中。缺价不算触及。",
        epilog="""在项目根目录执行
  PYTHONPATH=.:backend:scripts backend/.venv/bin/python scripts/weekly_swing_review.py data /tmp/swing-review --as-of 2026-12-11

review.json 汇总已到期的归档周，列出未到期周、行情指纹和各周版本。
最早归档之后缺档的已到期周列在 unarchived_matured，不进入分母。
weekly.csv 每周对照原三只、市值前三、全趋势和随机三只。week_hit 为任一只命中。
random3 为同周趋势池不放回抽取至多三只的理论期望，非实抽。空名单周也计入分母。
before、risk、neither 为先涨、先跌、均未触及的股票周数，end 为期末仍涨至少 50% 的数量。
events.csv 逐股列出首次触及日期和缺价周数。weekly.csv 的 missing 为有缺价的股票周数。
只评价归档发现效果，不模拟成交。缺少 P0 时按本地分区核算，需另核交易日完整性。""",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument(
        "data", type=Path, help="含 kline_daily_enriched 的本地数据根目录"
    )
    parser.add_argument("out", type=Path, help="报告目录，同名结果会覆盖")
    parser.add_argument(
        "--archive", type=Path, help="归档目录，默认 DATA/research/weekly-swing"
    )
    parser.add_argument(
        "--as-of",
        type=date.fromisoformat,
        metavar="YYYY-MM-DD",
        help="仅用截至此日的完整交易周，默认最近已收盘周五",
    )
    parser.add_argument(
        "--revision",
        dest="revisions",
        action="append",
        default=[],
        metavar="YYYY-MM-DD=SHA256",
        help="同日有多个版本时必须显式选择，可重复",
    )
    try:
        report = run(**vars(parser.parse_args()))
    except (
        ValueError,
        KeyError,
        TypeError,
        OSError,
        pl.exceptions.PolarsError,
        HTTPException,
    ) as exc:
        parser.error(str(exc))
    print(
        f"已到期 {report['matured']} 周，未到期 {len(report['pending'])} 周，交易日历 {report['calendar']}"
    )
    for method, row in report["summary"].items():
        rate = f"{row['week_rate']:.2%}" if row["weeks"] else "暂无"
        print(f"{method} 周命中率 {rate}")


if __name__ == "__main__":
    main()
