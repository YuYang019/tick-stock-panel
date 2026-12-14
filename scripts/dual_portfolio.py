"""Replay two independent weekly routes and two allocation policies in the stock engine."""

import argparse
import json
from datetime import date
from pathlib import Path

import numpy as np
import polars as pl

from ma120_rotation import (
    BacktestEngine,
    DataStore,
    KlineRepository,
    MatcherConfig,
    StrategyBacktestService,
    build_market_matrix_from_signals,
    load_benchmark,
    load_market_data_matrix_from_parquet,
    make_signal_matrix,
    week_ends,
)
from ma120_exits import week_rules

FIRST = "2017-12-29"
LAST = "2026-12-11"


def rank_signals(df):
    frame = df.select("day", "symbol", "score")
    if (
        frame.n_unique(["day", "symbol"]) != len(frame)
        or not frame["score"].is_finite().fill_null(False).all()
    ):
        raise ValueError("候选重复或分数无效")
    return frame.sort(
        ["day", "score", "symbol"], descending=[False, True, False]
    ).with_columns(rank=pl.col("day").cum_count().over("day"))


def combine(a, b):
    """Alternate nominations within each week. First slot to A, then B."""
    both = pl.concat(
        [
            rank_signals(df).select(
                "day", "symbol", score=-(pl.col("rank").cast(pl.Int64) * 2 + i)
            )
            for i, df in enumerate([a, b])
        ]
    )
    return both.sort(["day", "score"], descending=[False, True]).unique(
        ["day", "symbol"], keep="first", maintain_order=True
    )


def market_gate(prices, ends):
    """Only allow new positions above a rising 20-week broad market average."""
    week = prices[ends]
    avg = np.full(len(week), np.nan)
    avg[19:] = np.lib.stride_tricks.sliding_window_view(week, 20).mean(axis=1)
    return (week > avg) & (avg > np.roll(avg, 4)) & (np.arange(len(week)) >= 23)


def metrics(days, nav, exposure):
    peak = np.maximum.accumulate(np.maximum(nav, 1.0))
    years = (date.fromisoformat(days[-1]) - date.fromisoformat(days[0])).days / 365.25
    cut = np.searchsorted(days, "2024-01-01")
    return dict(
        total=nav[-1] - 1,
        cagr=nav[-1] ** (1 / years) - 1,
        dd=(nav / peak - 1).min(),
        exposure=exposure.mean(),
        early=nav[cut - 1] - 1,
        late=nav[-1] / nav[cut - 1] - 1,
    )


def input_groups(folder):
    for name in ["A", "B", "cycle"]:
        frame = pl.read_csv(
            folder / (name + ".csv"),
            columns=["day", "symbol", "score", "case"],
            schema_overrides={"score": pl.Float64},
        )
        for (key,), sub in frame.partition_by("case", as_dict=True).items():
            yield (
                key,
                sub.select("day", "symbol", "score").filter(
                    pl.col("day").is_between(pl.lit(FIRST), pl.lit(LAST))
                ),
            )


def weekly_pool(archive):
    meta = json.loads((archive / "current.json").read_text())
    parts = [
        archive / "objects" / (v["sha256"] + ".parquet")
        for k, v in meta["files"].items()
        if k.startswith("features/")
    ]
    return (
        pl.scan_parquet(parts)
        .filter(pl.col("listed") & ~pl.col("is_st"))
        .select(
            pl.col("trade_date").str.to_date("%Y%m%d").cast(pl.String).alias("day"),
            pl.col("ts_code").alias("symbol"),
            "l1_code",
        )
    )


def signal_grid(m, days, ends, exit_, df):
    # Rank only after any scenario-specific exclusions, at the signal close.
    rows = rank_signals(df)
    ti = {days[i]: i for i in ends}
    ti[days[-1]] = len(days) - 1
    sj = {s: j for j, s in enumerate(m.symbols)}
    t = np.array([ti[d] for d in rows["day"]], dtype=int)
    j = np.array([sj[s] for s in rows["symbol"]], dtype=int)
    # Drop the last observation without an execution day. A concurrent exit has priority.
    ok = (t < len(days) - 1) & (exit_[t, j] == 0) & np.isfinite(m.close[t, j])
    entry = np.zeros(m.shape, np.uint8)
    score = np.zeros(m.shape, np.float32)
    entry[t[ok], j[ok]] = 1
    score[t[ok], j[ok]] = 100 / (rows["rank"].to_numpy()[ok] ** 0.5)
    signals = make_signal_matrix(
        m.shape,
        entry=entry,
        exit=exit_,
        score=score,
        entry_signal_code=np.where(entry, 0, -1).astype(np.int16),
        exit_signal_code=np.where(exit_, 0, -1).astype(np.int16),
        entry_signal_ids=("week_entry",),
        exit_signal_ids=("week_exit",),
    )
    return build_market_matrix_from_signals(
        m, signals, entry_delay_bars=1, exit_delay_bars=1
    ), int(ok.sum())


def match(engine, matrix, n=10, capital=1000000.0, fee=1.0, stop=None):
    cfg = MatcherConfig(
        matching="open_t+1",
        entry_fill="open_t+1",
        exit_fill="open_t+1",
        commission_pct=0.0002 * fee,
        stamp_tax_pct=0.0005 * fee,
        slippage_bps=5.0 * fee,
        stop_loss_pct=stop,
        max_positions=n,
        initial_capital=capital,
    )
    r = engine.simulate_market_matrix(matrix, cfg)
    if r.stats.get("error"):
        raise ValueError(r.stats["error"])
    trades = [StrategyBacktestService._trade_to_dict(t) for t in r.trades]
    curve = [c for c in r.equity_curve if str(c["date"]) > FIRST]
    if any(t["entry_date"] <= t["entry_signal_date"] for t in trades):
        raise ValueError("不是信号后入场")
    if abs(capital + sum(t["pnl_amount"] for t in trades) - curve[-1]["value"]) > 5:
        raise ValueError("净值无法与成交对账")
    return curve, trades


def joint_curve(a, b):
    combined = []
    for x, y in zip(a, b, strict=True):
        if x["date"] != y["date"]:
            raise ValueError("时间轴不一致")
        value = x["value"] + y["value"]
        combined.append(
            dict(
                date=x["date"],
                value=value,
                positions=x["positions"] + y["positions"],
                exposure=(x["value"] * x["exposure"] + y["value"] * y["exposure"])
                / value,
            )
        )
    return combined


def fine_industry(pool, archive, meta):
    """Join dated constituent intervals. Later entries take priority on a changeover."""
    parts = [
        archive / "objects" / (v["sha256"] + ".parquet")
        for k, v in meta.items()
        if k.startswith("index_member_all/")
    ]
    membership = pl.read_parquet(parts).select(
        pl.col("ts_code").alias("symbol"),
        "in_date",
        "out_date",
        "l3_code",
        "l3_name",
        "name",
    )
    dated = pool.with_columns(dt=pl.col("day").str.replace_all("-", "")).join(
        membership, on="symbol"
    )
    return (
        dated.filter(
            pl.col("dt").is_between(
                pl.col("in_date"), pl.col("out_date").fill_null("99991231")
            )
        )
        .sort(["day", "symbol", "in_date", "l3_code"])
        .unique(["day", "symbol"], keep="last", maintain_order=True)
        .select("day", "symbol", "l3_code", "l3_name", "name")
        .with_columns(fine_n=pl.len().over("day", "l3_code"))
    )


def clustered(df):
    """At least three signals including self, at least a quarter of the subindustry."""
    return df.filter(
        pl.col("l3_code").is_not_null()
        & (pl.col("fine_hits") >= 3)
        & (4 * pl.col("fine_hits") >= pl.col("fine_n"))
    )


def with_size(archive, groups, folder):
    """Use contemporary capitalization, not a trailing percentile of each stock."""
    meta = json.loads((archive / "current.json").read_text())["files"]
    keys = ["A", "B", "cycle", "long_cycle", "reclaim"]
    days = sorted(set().union(*(set(groups[k]["day"]) for k in keys)))
    parts = [
        archive / "objects" / (v["sha256"] + ".parquet")
        for k, v in meta.items()
        if k.startswith("daily_basic/")
    ]
    sizes = (
        pl.scan_parquet(parts)
        .filter(pl.col("trade_date").is_in([d.replace("-", "") for d in days]))
        .select(
            pl.col("trade_date").str.to_date("%Y%m%d").cast(pl.String).alias("day"),
            pl.col("ts_code").alias("symbol"),
            pl.col("total_mv").alias("size"),
        )
        .filter(pl.col("size") > 0)
        .collect()
    )
    pool = weekly_pool(archive).filter(pl.col("day").is_in(days)).collect()
    industries = fine_industry(pool, archive, meta)
    industries.filter(
        (pl.col("l3_name") == "锂") & (pl.col("day") == "2025-06-27")
    ).write_csv(folder / "lithium_members.csv")
    pool = pool.join(industries, on=["day", "symbol"], how="left", validate="1:1")
    counts = pool.group_by("day", "l1_code").len(name="sector_n")
    frames = []
    for name in keys:
        df = (
            rank_signals(groups[name])
            .join(sizes, on=["day", "symbol"], how="left", validate="1:1")
            .join(pool, on=["day", "symbol"], how="left", validate="1:1")
        )
        print("missing cap", name, df["size"].null_count(), flush=True)
        df = (
            df.with_columns(pl.col("size").fill_null(0))
            .join(counts, on=["day", "l1_code"], how="left")
            .with_columns(
                fine_hits=pl.len().over(["day", "l3_code"]),
                peers=pl.len().over(["day", "l1_code"]),
                candidates=pl.len().over("day"),
            )
            .sort(["day", "size", "symbol"], descending=[False, True, False])
            .with_columns(
                cap_rank=pl.col("day").cum_count().over("day"), case=pl.lit(name)
            )
        )
        frames.append(df)
        groups[name + "_cap"] = df.select("day", "symbol", score=pl.col("size"))
        if name in ("reclaim", "B", "long_cycle"):
            cluster = clustered(df)
            groups[name + "_cluster"] = cluster.select(
                "day", "symbol", score=pl.col("size")
            )
            groups[name + "_one"] = cluster.unique(
                ["day", "l3_code"], keep="first", maintain_order=True
            ).select("day", "symbol", score=pl.col("size"))
            peers = df.filter(
                (pl.col("peers") >= 3) & (pl.col("peers") / pl.col("sector_n") >= 0.05)
            )
            groups[name + "_peers"] = peers.select(
                "day", "symbol", score=pl.col("size")
            )
    pl.concat(frames).write_csv(folder / "ranks.csv")
    for key in ("reclaim", "long_cycle"):
        groups[key + "_joint"] = combine(groups[key + "_cap"], groups["B_cap"])


def run(data, archive, folder):
    out = folder / "portfolios"
    out.mkdir(exist_ok=True, parents=True)
    groups = dict(input_groups(folder))
    # Only the comparatively small A series needs this filter. The other
    # generators already apply status on the signal day.
    pool = weekly_pool(archive)
    a_keys = (
        pl.concat([v for k, v in groups.items() if k.startswith("A")])
        .select("day", "symbol")
        .unique()
    )
    ok = (
        pool.filter(pl.col("day").is_in(a_keys["day"].unique().to_list()))
        .join(a_keys.lazy(), on=["day", "symbol"], how="semi")
        .collect()
    )
    for name, frame in list(groups.items()):
        if name.startswith("A"):
            groups[name] = frame.join(ok, on=["day", "symbol"], how="semi")
        print(name, len(frame), len(groups[name]), flush=True)
    with_size(archive, groups, folder)
    market = load_market_data_matrix_from_parquet(
        data / "kline_daily_enriched",
        date(2016, 12, 13),
        date(2026, 12, 11),
        field_columns={"raw_close"},
        instruments=pl.read_parquet(data / "instruments/instruments.parquet"),
    )
    days = [s[:10] for s in market.timestamp_labels]
    ends = week_ends(days)
    rules = week_rules(market.close, market.low, days)
    benchmark = load_benchmark(data)
    prices = {str(d): c for d, c in benchmark.rows()}
    week_ok = market_gate(np.array([prices[d] for d in days]), ends)
    allowed = [days[t] for t in ends[week_ok]]
    print("matrix", market.shape, len(allowed), flush=True)
    groups["joint"] = combine(groups["A"], groups["B"])
    groups["joint_cycle"] = combine(groups["cycle"], groups["B"])
    store = DataStore(data, defer_database=True)
    engine = BacktestEngine(KlineRepository(store))
    report = []
    sleeves = {}

    def record(key, n, curve, trades, capital):
        nav = np.array([c["value"] for c in curve]) / capital
        p = np.array([t["pnl_pct"] for t in trades])
        dy = [str(c["date"]) for c in curve]
        summary = dict(
            case=key,
            signals=n,
            trades=len(p),
            win=float((p > 0).mean()),
            median=float(np.median(p)),
            hold=float(np.median([t["duration"] for t in trades])),
            **metrics(dy, nav, np.array([c["exposure"] for c in curve])),
        )
        report.append(summary)
        print(
            key,
            n,
            len(p),
            *[
                round(summary[k] * 100, 2)
                for k in ("total", "dd", "early", "late", "exposure")
            ],
            flush=True,
        )
        (out / f"{key}.json").write_text(
            json.dumps(
                dict(summary=summary, curve=curve, trades=trades),
                default=str,
                ensure_ascii=False,
            )
        )
        pl.DataFrame(report).write_csv(out / "report.csv")

    try:
        for name, df in groups.items():
            test = name in (
                "A",
                "B",
                "joint",
                "cycle",
                "joint_cycle",
                "reclaim",
                "B_cap",
                "reclaim_cap",
                "long_cycle_cap",
                "reclaim_joint",
            )
            matrix, n = signal_grid(market, days, ends, rules["w10"], df)
            curve, trades = match(engine, matrix)
            record(name, n, curve, trades, 1000000)
            if test:
                for suffix, options in [
                    ("5", dict(n=5)),
                    ("20", dict(n=20)),
                    ("fee2", dict(fee=2.0)),
                    ("stop6", dict(stop=-0.06)),
                ]:
                    record(
                        name + "_" + suffix,
                        n,
                        *match(engine, matrix, **options),
                        1000000,
                    )
                if name in ("A", "B", "cycle"):
                    sleeves[name] = (*match(engine, matrix, n=5, capital=500000.0), n)
            del matrix
            if test:
                stress = [
                    ("market", rules["w10"], df.filter(pl.col("day").is_in(allowed))),
                    ("confirm", rules["w10x2"], df),
                    ("floor", rules["wlow4"], df),
                ]
                if trades:
                    winners = sorted(trades, key=lambda t: -t["pnl_amount"])[:2]
                    excluded = pl.DataFrame(
                        dict(
                            day=[t["entry_signal_date"] for t in winners],
                            symbol=[t["symbol"] for t in winners],
                        )
                    )
                    stress.append(
                        (
                            "no2",
                            rules["w10"],
                            df.join(excluded, on=["day", "symbol"], how="anti"),
                        )
                    )
                for suffix, rule, subset in stress:
                    matrix, n = signal_grid(market, days, ends, rule, subset)
                    record(name + "_" + suffix, n, *match(engine, matrix), 1000000)
                    del matrix
        for key in ("A", "cycle"):
            x, ta, na = sleeves[key]
            y, tb, nb = sleeves["B"]
            record(
                key + "_50_B_50",
                na + nb,
                joint_curve(x, y),
                [dict(t, route=key) for t in ta] + [dict(t, route="B") for t in tb],
                1000000,
            )
    finally:
        store.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("data", "archive", "folder"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    run(args.data, args.archive, args.folder)
