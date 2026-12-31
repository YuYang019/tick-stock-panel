"""Offline replication: supply the standard local data root and an empty output folder."""

import argparse
import csv
from dataclasses import asdict
from datetime import date
import gzip
import hashlib
import json
from pathlib import Path
import time

import numpy as np

from examples.weekly_desk.backend import (
    evidence,
    extension,
    market,
    swing,
    validation,
    validation_data as tape,
    validation_engine as engine,
    guide_path_patterns as patterns,
)
from entry_book import Observation, Replay, Pair, PLANS, DURATION, WAIT_SALE


FIRST = date(2018, 1, 26)
END = date(2026, 12, 25)
STRESSES = ("normal", "fees", "thin", "reverse")
QUANTITIES = (2, 3)


def write(out, name, rows, compress=False):
    destination = out / (name + ".csv" + (".gz" if compress else ""))
    op = gzip.open if compress else open
    with op(destination, "wt", encoding="utf-8-sig", newline="") as handle:
        writer = None
        for row in rows:
            if writer is None:
                writer = csv.DictWriter(handle, row)
                writer.writeheader()
            writer.writerow(row)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def audit(root, cut):
    raw = validation.raw_path(root)
    doc = root / "research/p0/current.json"
    folders = (
        root / "kline_daily",
        root / "kline_daily_enriched",
        root / "kline_index_enriched",
    )
    files = sorted(
        f
        for folder in folders
        for f in folder.glob("date=*/part.parquet")
        if f.parent.name[5:] <= str(cut)
    )
    files += sorted(raw.rglob("*.parquet")) + [doc]
    files += [
        doc.parent / "objects" / (row["sha256"] + ".parquet")
        for row in json.loads(doc.read_bytes())["files"].values()
    ]
    return extension._stamp(files)


class Market:
    def __init__(self, root, cut):
        self.root = root
        self.end = cut
        self.raw = validation.raw_path(root)
        self.axis = sorted(tape._securities(root))
        self.ids = {s: i for i, s in enumerate(self.axis)}
        paths = extension.archive_paths(root, cut.strftime("%Y%m%d"))
        weeks, objects, stamp = swing.inputs(root, cut, paths)
        self.days = [w[-1][0] for w in weeks]
        self.idx = {d: i for i, d in enumerate(self.days)}
        first = next(i for i, d in enumerate(self.days) if d >= FIRST)
        self.first = first
        self.offset = first - swing.WARMUP
        weekly = np.empty((len(weeks), len(self.axis), 5))
        benchmark = {}
        # Small chronological slices bound the peak memory, no market files are copied.
        for k in range(0, len(weeks), 13):
            portion = weeks[k : k + 13]
            benchmark.update(market._daily(root, portion))
            _, bars, ends = evidence.load(portion, self.axis)
            weekly[k : k + len(portion)] = patterns.weekly(bars, ends)
        result = patterns.flags(weekly)
        keep = ("breakout", "base", "pullback", "staged")
        self.paths = {k: result[k] for k in keep}
        self.checks = []
        for end in (date(2020, 12, 31), date(2023, 12, 31), date(2025, 6, 27)):
            until = sum(d <= end for d in self.days)
            short = patterns.flags(weekly[:until])
            for field, values in result.items():
                if not np.array_equal(short[field], values[:until], equal_nan=True):
                    raise ValueError("截断后历史周状态发生变化")
            self.checks.append(str(self.days[until - 1]))
            del short
        del weekly, result
        self.benchmark = np.array([benchmark[d][0] for d in self.days])
        ends = np.cumsum(list(map(len, weeks)))
        self.mature = max(
            self.days[t]
            for t in range(len(weeks) - DURATION)
            if ends[-1] - ends[t + DURATION] >= WAIT_SALE
        )
        self.history = dict(
            swing._history(weeks[self.offset :], objects, paths[1:], stamp)
        )
        self.start = FIRST

    def sessions(self):
        return tape.sessions(self.root, self.end, self.start, self.raw)

    def regime(self, t):
        ret = self.benchmark[t] / self.benchmark[t - 26] - 1
        return "up" if ret >= 0.10 else "down" if ret <= -0.10 else "side"

    def observations(self, frame):
        """The expanded group here adds only the 50% exclusion. Not used to trade."""
        t = self.idx[frame.day]
        assert t - self.offset == frame.week
        if frame.state != "up":
            return
        items = self.history[frame.day.strftime("%Y%m%d")]
        for rank, s in enumerate(frame.trend, 1):
            j = self.ids[s]
            q = frame.quote(s)
            if not q.close or not q.scale:
                raise ValueError("在榜标的缺失报价")
            group = "first" if self.paths["breakout"][t, j] else "ordinary"
            yield Observation(
                frame.day,
                frame.week,
                s,
                self.regime(t),
                group,
                rank,
                q.close * q.scale,
                q.gain13,
            )
        for s in items:
            q = frame.quote(s)
            if q.overextended and self.paths["breakout"][t, self.ids[s]]:
                assert s not in frame.trend
                yield Observation(
                    frame.day,
                    frame.week,
                    s,
                    self.regime(t),
                    "over",
                    0,
                    q.close * q.scale,
                    q.gain13,
                )


def schedules(cut):
    """Rules are fixed before each calendar split. No carry from an earlier period."""
    yield "full", FIRST, cut
    for left, right in ((2018, 2020), (2021, 2023), (2024, 2026)):
        yield (
            f"{left}-{right}",
            max(FIRST, date(left, 1, 1)),
            min(cut, date(right, 12, 31)),
        )
    for year in range(2018, 2027):
        yield str(year), max(FIRST, date(year, 1, 1)), min(cut, date(year, 12, 31))


def books(cut, exclusions):
    if exclusions:
        for (plan, seats), symbol in exclusions.items():
            yield Replay(plan, seats, FIRST, cut, "full", "omit", symbol)
        return
    for tag, lo, hi in schedules(cut):
        for stress in STRESSES if tag == "full" else ("normal",):
            for plan in PLANS:
                for count in QUANTITIES:
                    yield Replay(plan, count, lo, hi, tag, stress)


def summary(book, frame, first_pass):
    item = book.finish(frame)
    if first_pass and book.tag == "full" and book.stress == "normal":
        return item, (book.plan, book.slots), item["top"]
    return item, None, None


class Study:
    def __init__(self, market_input, out):
        self.market = market_input
        self.out = out
        self.accounts = []
        self.trades = []
        self.fills = []
        self.curves = []
        self.rows = []
        self.origins = []
        self.events = []
        self.parity = []

    def emit(self, book, frame):
        for t, nav in book.weekly:
            self.curves.append(
                dict(
                    plan=book.plan,
                    seats=book.slots,
                    period=book.tag,
                    stress=book.stress,
                    day=t,
                    nav=nav,
                )
            )
        if book.tag == "full" and book.stress == "normal":
            for trade in book.trades:
                self.trades.append(dict(plan=book.plan, seats=book.slots, **trade))
            for e in book.events:
                self.fills.append(dict(plan=book.plan, seats=book.slots, **e))

    def run(self, exclude=None):
        cases = {}
        windows = {}
        jobs = list(books(self.market.end, exclude))
        first_pass = not exclude
        leaders = {}
        rows = []
        previous = None
        witness = [engine.Account("A", n) for n in QUANTITIES] if first_pass else []
        for frame in self.market.sessions():
            # Close annual slices on the actual last observed session.
            for book in jobs[:]:
                if frame.day > book.last:
                    if previous is None:
                        raise ValueError("空年度")
                    row, _, _ = summary(book, previous, False)
                    self.accounts.append(row)
                    self.emit(book, previous)
                    jobs.remove(book)
            for key, event in list(cases.items()):
                event.mark(frame)
                if event.days_after == WAIT_SALE:
                    rows.extend(event.export())
                    del cases[key]
            routes = {k: [] for k in self.market.paths}
            routes["first"] = []
            for control in witness:
                control.step(frame)
            if frame.week is not None:
                t = self.market.idx[frame.day]
                for obs in tuple(windows.values()):
                    if frame.week - obs.week > patterns.WAIT:
                        del windows[obs.symbol]
                        continue
                    for method in ("base", "pullback", "staged"):
                        if self.market.paths[method][t, self.market.ids[obs.symbol]]:
                            allowed = (
                                frame.state == "up"
                                and frame.quote(obs.symbol).recovered
                            )
                            if allowed:
                                routes[method].append(obs)
                            case = cases.get((obs.week, obs.symbol))
                            if case:
                                case.submit(frame, method, allowed)
                for obs in self.market.observations(frame):
                    if first_pass:
                        self.origins.append(asdict(obs))
                        if obs.day <= self.market.mature:
                            case = Pair(obs)
                            cases[obs.week, obs.symbol] = case
                            case.submit(frame, "first", True)
                    if obs.group == "first":
                        assert obs.symbol not in windows
                        windows[obs.symbol] = obs
                        routes["first"].append(obs)
                if first_pass:
                    self.events.append(
                        dict(
                            day=frame.day,
                            market=frame.state,
                            regime=self.market.regime(t),
                            default=len(frame.trend) if frame.state == "up" else 0,
                            **{
                                k: len(routes[k])
                                for k in ("first", "base", "pullback", "staged")
                            },
                        )
                    )
            for book in jobs:
                if frame.day >= book.first:
                    book.update(frame, routes)
            previous = frame
        if cases:
            raise ValueError("有未完成固定观察窗口")
        for book in jobs:
            row, key, top = summary(book, previous, first_pass)
            self.accounts.append(row)
            self.emit(book, previous)
            if key:
                leaders[key] = top
                if book.plan == "A":
                    reference = next(a for a in witness if a.slots == book.slots)
                    if reference.curve != book.curve or reference.events != book.events:
                        raise ValueError("与正式账户逐日净值或交易流水不一致")
                    self.parity.append(
                        {
                            "seats": book.slots,
                            "days": len(book.curve),
                            "events": len(book.events),
                        }
                    )
        self.rows.extend(rows)
        return leaders

    def save(self):
        m = self.market
        write(self.out, "accounts", self.accounts)
        write(self.out, "weekly", self.curves, True)
        write(self.out, "origins", self.origins, True)
        write(self.out, "pairs", self.rows, True)
        write(self.out, "market", self.events)
        write(self.out, "orders", self.fills, True)
        write(self.out, "closed", self.trades, True)
        provenance = dict(
            first=str(m.days[0]),
            start=str(FIRST),
            end=str(m.end),
            calendar_weeks=len(m.days),
            weeks=len(self.events),
            symbols=len(m.axis),
            p0=digest(m.root / "research/p0/current.json"),
            version=engine.VERSION,
            shape_cutoffs=m.checks,
            control_ledgers=self.parity,
            mature_through=str(m.mature),
            horizon=DURATION,
            extra_sessions=WAIT_SALE,
            signal_events=len(self.origins),
            fixed_rows=len(self.rows),
            portfolio_paths=len(self.accounts),
            negative_results_included=True,
        )
        (self.out / "scope.json").write_text(
            json.dumps(provenance, ensure_ascii=False, indent=2) + "\n"
        )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--root", type=Path, required=True, help="Stock local data root"
    )
    parser.add_argument(
        "--out", type=Path, required=True, help="New research directory"
    )
    args = parser.parse_args()
    root = args.root.resolve()
    out = args.out.resolve()
    if out.is_relative_to(root) or out.exists():
        parser.error("Choose a new output directory outside the source data.")
    out.mkdir(parents=True)
    start = time.monotonic()
    before = audit(root, END)
    trial = Study(Market(root, END), out)
    print(
        "Weekly coverage and prefix checks ready",
        round(time.monotonic() - start, 1),
        flush=True,
    )
    leaders = trial.run()
    print(
        "Reference runs complete",
        len(leaders),
        round(time.monotonic() - start, 1),
        flush=True,
    )
    trial.run(leaders)
    if before != audit(root, END):
        raise ValueError("源数据在生成过程中发生变化")
    trial.save()
    print(
        "Verified",
        len(trial.accounts),
        "account paths",
        round(time.monotonic() - start, 1),
        flush=True,
    )


if __name__ == "__main__":
    main()
