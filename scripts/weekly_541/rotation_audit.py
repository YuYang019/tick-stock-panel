"""Check exact cutoffs, including previous IO boundaries and two worked examples."""

import argparse
import json
from datetime import date, timedelta
from hashlib import sha256
from math import isclose
from pathlib import Path
from types import SimpleNamespace

import pandas as pd
import polars as pl

from examples.weekly_desk.backend import extension, history, line_signals
from examples.weekly_desk.backend import guide_rotation as rotation


def same(expected, computed):
    if expected is None:
        return pd.isna(computed)
    if isinstance(expected, float):
        return isclose(expected, computed, rel_tol=1e-10, abs_tol=1e-10)
    if isinstance(expected, bool):
        return str(expected) == str(computed)
    return expected == computed


def raw_amounts(root, cut, week):
    """Separate day-to-week computation for all industries at a worked cutoff."""
    weeks = extension.calendar(root, cut, 8)
    pools = history._pools(root, weeks, cut, warmup=0)
    sums = []
    for sessions, group in zip(weeks, pools, strict=True):
        raw = pl.concat(
            [
                pl.read_parquet(
                    path,
                    columns=["symbol", "date", "volume", "close", "amount"],
                    hive_partitioning=False,
                ).filter(
                    (pl.col("date") == d)
                    & (pl.col("volume") > 0)
                    & (pl.col("close") > 0)
                )
                for d, path in sessions
            ]
        )
        assert raw.unique(["symbol", "date"]).height == raw.height
        amounts = (
            raw.group_by("symbol")
            .agg(
                pl.when(pl.col("amount").is_finite().fill_null(False).all())
                .then(pl.col("amount").sum())
                .alias("amount")
            )
            .filter(pl.col("amount") > 0)
            .join(group.select("symbol", "l2_name"), on="symbol")
        )
        by_group = dict(
            amounts.group_by("l2_name").agg(pl.col("amount").sum()).iter_rows()
        )
        sums.append((len(sessions), amounts["amount"].sum(), by_group))
    nleft, lhs, _ = zip(*sums[:4], strict=True)
    nright, rhs, _ = zip(*sums[4:], strict=True)
    for sector in week["rows"]:
        amounts = [row[2][sector["name"]] for row in sums]
        old = sum(amounts[:4]) / sum(lhs)
        new = sum(amounts[4:]) / sum(rhs)
        growth = (sum(amounts[4:]) / sum(nright)) / (sum(amounts[:4]) / sum(nleft)) - 1
        assert same(old, sector["old_share"]) and same(new, sector["share"])
        assert same(growth, sector["amount_change"])
    return 3 * week["covered"]


def audit(root, folder):
    meta = json.loads((folder / "coverage.json").read_text(encoding="utf-8"))
    assert (
        sha256((root / "research/p0/current.json").read_bytes()).hexdigest()
        == meta["p0_sha256"]
    )
    data = pd.read_csv(folder / "panel.csv.gz", low_memory=False)
    assert (
        len(data) == meta["weekly_rows"] and not data.duplicated(["day", "name"]).any()
    )
    assert not data[~data.full].ret13.notna().any()
    key = ["2025-06-27", "2026-12-25"]
    dates = set(data[data.day.isin(key)].day)
    dates.update(data.groupby("year").day.min().to_list())
    dates.update(data[data.t % 60 == 16].day.to_list())
    report = []
    manifest = root / "research/p0/current.json"

    def version():
        return extension._stamp([manifest])

    for day in sorted(dates):
        d = date.fromisoformat(day)
        cut = d + timedelta(days=4 - d.weekday())
        view = SimpleNamespace(
            root=root,
            cut=cut,
            day=day,
            source=meta["p0_sha256"],
            stamp=version(),
            version=version,
            stocks={},
        )
        visible = rotation.read(view)
        by_name = data[data.day == day].set_index("name")
        assert visible["day"] == day and visible["status"] != "missing"
        assert visible["covered"] == len(by_name)
        shared = sorted(set(visible["rows"][0]) & set(by_name.columns))
        checks = 0
        if day in key:
            lines = line_signals.frames(view, 1)[-1]["industries"]
            states = {r["name"]: rotation._line_status(r) for r in lines}
            assert all(r["line"] == states[r["name"]] for r in visible["rows"])
            checks = raw_amounts(root, cut, visible)
        for row in visible["rows"]:
            for field in shared:
                actual = by_name.at[row["name"], field]
                assert same(row[field], actual), (
                    day,
                    row["name"],
                    field,
                    row[field],
                    actual,
                )
        report.append(
            {
                "day": day,
                "groups": len(by_name),
                "fields": len(shared),
                "raw_amount_checks": checks,
                "point_checks": len(shared) * len(by_name),
            }
        )
        print("OK", report[-1], flush=True)
    return pd.DataFrame(report)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("data", type=Path)
    p.add_argument("folder", type=Path)
    args = p.parse_args()
    if args.folder.resolve().is_relative_to(args.data.resolve()):
        p.error("请在行情目录之外生成结果")
    checks = audit(args.data, args.folder)
    checks.to_csv(args.folder / "audit.csv", index=False)
    print(
        "PASS", len(checks), checks.point_checks.sum(), checks.raw_amount_checks.sum()
    )


if __name__ == "__main__":
    main()
