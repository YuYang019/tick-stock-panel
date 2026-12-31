"""Supplementary known-case walk-through, independent from strategy selection.
Run from the project root with PYTHONPATH=.:backend. Supply local data root, saving directory
and the case codes. No external source or credentials. The case codes are chosen with hindsight.
"""

from pathlib import Path
from datetime import date, timedelta
from argparse import ArgumentParser
import os
import sys
import csv
import re

import numpy as np
from examples.weekly_desk.backend import (
    evidence,
    extension,
    guide_path_patterns as patterns,
    guide_paths,
    guide_watch,
    agent,
)


def run():
    p = ArgumentParser()
    p.add_argument("root", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("codes", nargs="+")
    p.add_argument("--start", type=date.fromisoformat, default=date(2024, 9, 24))
    p.add_argument("--through", type=date.fromisoformat, default=date(2026, 12, 25))
    opt = p.parse_args()
    root = opt.root.resolve()
    out = opt.out.resolve()
    if out.is_relative_to(root):
        p.error("请将输出放在行情目录之外")
    if len(set(opt.codes)) != len(opt.codes) or not all(
        re.fullmatch(r"[0-9]{6}\.(SZ|SH|BJ)", k) for k in opt.codes
    ):
        p.error("代码不可重复，格式示例 600000.SH")
    through = extension.complete_friday(opt.through)

    def guard(e, a):
        if e in ("socket.connect", "socket.bind", "socket.getaddrinfo"):
            raise RuntimeError("local only")
        if (
            e == "open"
            and not isinstance(a[0], int)
            and a[2] & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND)
            and Path(a[0]).resolve().is_relative_to(root)
        ):
            raise RuntimeError("read only")

    sys.addaudithook(guard)
    weeks = extension.calendar(root, through, 10000)
    first = next((i for i, g in enumerate(weeks) if g[-1][0] >= opt.start), None)
    if first is None or first < 39:
        p.error("需至少 39 个历史周和一个目标周")
    out.mkdir(parents=True, exist_ok=False)
    weeks = weeks[first - 39 :]
    symbols = opt.codes
    labs = []
    for i in range(0, len(weeks), 10):
        _, q, ends = evidence.load(weeks[i : i + 10], symbols)
        labs.append(patterns.weekly(q, ends))
    matrix = np.concatenate(labs)
    all_flags = patterns.flags(matrix)
    identified = []
    for i, g in enumerate(weeks):
        day = g[-1][0]
        if day < opt.start:
            continue
        sample = matrix[i - 39 : i + 1]
        candidate = patterns.flags(sample)["breakout"][-1]
        assert np.array_equal(all_flags["breakout"][i], candidate)
        if candidate.any():
            identified.append((i, list(np.flatnonzero(candidate))))
    print(
        "Candidate weeks",
        len(identified),
        "events",
        sum(len(x[1]) for x in identified),
        flush=True,
    )
    rows = []
    for i, hits in identified:
        day = weeks[i][-1][0]
        friday = day + timedelta(days=4 - day.weekday())
        assert friday <= through
        view = agent.View(root, friday)
        assert view.day == str(day)
        actual = guide_watch.read(view)
        assert actual["ready"] and actual["day"] == str(day)
        menu = {r["symbol"]: r for r in actual["rows"] if "breakout" in r["paths"]}
        for j in hits:
            symbol = symbols[j]
            rec = {
                "day": str(day),
                "as_of": str(friday),
                "code": symbol,
                "watch": symbol in menu,
                "name": "",
                "leader": "",
                "over50": "",
                "gain13": "",
                "eligible_universe": symbol in view.stocks,
                "market": "",
                "also": "",
                "end_day": "",
                "end_ret": "",
                "max_dd": "",
                "max_gain": "",
            }
            if rec["eligible_universe"]:
                assert symbol in menu
                a = menu[symbol]
                b = guide_paths.read(view, symbol)
                assert b["ready"] and b["entry"]["anchor"]["day"] == a["anchor"] == str(
                    day
                )
                rec.update(
                    name=a["name"],
                    leader=a["leader"],
                    over50=a["over"],
                    gain13=a["gain13"],
                    market=view.base["market"]["state"],
                    also="|".join(x for x in a["paths"] if x != "breakout"),
                )
            # The observed row was frozen above; the outcome is a separate price-only label.
            closes = matrix[i : i + 14, j, 3]
            if len(closes) == 14 and np.isfinite(closes).all():
                rec.update(
                    end_day=str(weeks[i + 13][-1][0]),
                    end_ret=closes[-1] / closes[0] - 1,
                    max_dd=np.min(closes / np.maximum.accumulate(closes) - 1),
                    max_gain=closes.max() / closes[0] - 1,
                )
            rows.append(rec)
            print(
                day,
                symbol,
                rec["name"],
                rec["market"],
                rec["over50"],
                rec["leader"],
                flush=True,
            )
    columns = "day as_of code watch name leader over50 gain13 eligible_universe market also end_day end_ret max_dd max_gain"
    with (out / "named.csv").open("x", newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fieldnames=columns.split(), lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    print("Checks passed", len(rows), flush=True)


if __name__ == "__main__":
    run()
