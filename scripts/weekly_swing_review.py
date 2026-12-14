"""Offline audit of archived swing-v1 lists. All ratios use one weekly close panel."""

import argparse
import csv
import hashlib
import json
import math
import sys
from collections import defaultdict
from datetime import date
from pathlib import Path

import polars as pl
from fastapi import HTTPException

if __name__ == "__main__" and not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from examples.weekly_desk.backend import extension, review

HORIZON = review.HORIZON
read_board = review.read_board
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

    index, close = review.close_panel(weeks, {s for r in records for s in r["trend"]})
    if extension._stamp(refs) != stamp_before:
        raise ValueError("复核期间行情或 P0 版本已改变，请重试")
    fingerprint = hashlib.sha256(json.dumps([ends, list(index)]).encode())
    fingerprint.update(close.astype("<f8", copy=False).tobytes())
    return ends, index, close, fingerprint.hexdigest(), bool(paths)


def events(record, i, ends, index, close):
    for row in review.events(record["trend"], i, ends, index, close):
        yield dict(
            **row,
            picks=int(row["symbol"] in record["picks"]),
            cap_picks=int(row["symbol"] in record["cap_picks"]),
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
