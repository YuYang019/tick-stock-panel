"""Point-in-time industry signals, independent of the formal trading queue."""

from datetime import date, timedelta
from hashlib import sha256
from types import SimpleNamespace
import io
import json

import numpy as np
import polars as pl
import pytest
from fastapi import HTTPException

from examples.weekly_desk.backend import line_industry, line_signals


def _put(root, metadata, key, frame):
    data = io.BytesIO()
    frame.write_parquet(data)
    digest = sha256(data.getvalue()).hexdigest()
    (root / "objects" / (digest + ".parquet")).write_bytes(data.getvalue())
    metadata["files"][key] = {"sha256": digest}


@pytest.fixture
def panel(tmp_path):
    start = date(2024, 5, 3)
    days = [start + timedelta(weeks=i) for i in range(48)]
    days[-2] -= timedelta(days=1)  # Holiday-shortened week.
    home = tmp_path / "research/p0"
    (home / "objects").mkdir(parents=True)
    meta = {"end": days[-1].strftime("%Y%m%d"), "files": {}}
    symbols = [f"S{i:03}" for i in range(120)]
    members = pl.DataFrame(
        {
            "ts_code": symbols,
            "name": symbols,
            "in_date": ["20200101"] * 120,
            "out_date": [None] * 120,
            "l1_name": ["上游"] * 120,
            "l2_name": [f"行业{i // 10:02}" for i in range(120)],
            "l3_code": [str(i // 10) for i in range(120)],
            "l3_name": [None] * 120,
        },
        schema_overrides={"out_date": pl.String, "l3_name": pl.String},
    )
    _put(home, meta, "index_member_all/Y", members)
    _put(home, meta, "index_member_all/N", members.head(0))
    for t, day in enumerate(days):
        values = [100 * 1.05**t]
        values += [100 * 0.98 ** min(t, 32) * 1.02 ** max(0, t - 32)] * 9
        values += [100 * (1.004 + 0.0002 * (j // 10)) ** t for j in range(10, 120)]
        frame = pl.DataFrame(
            dict(symbol=symbols, close=values, high=values)
        ).with_columns(
            date=pl.lit(day), volume=pl.lit(100.0), raw_close=pl.col("close") * 2
        )
        for key, table in (
            ("kline_daily_enriched", frame),
            (
                "kline_index_enriched",
                pl.DataFrame(
                    dict(
                        date=[day], symbol=["000985.CSI"], close=[100.0], amount=[500.0]
                    )
                ),
            ),
        ):
            dest = tmp_path / key / f"date={day}"
            dest.mkdir(parents=True)
            table.write_parquet(dest / "part.parquet")
    hist = pl.DataFrame(
        dict(
            trade_date=[day.strftime("%Y%m%d") for day in days for _ in symbols],
            ts_code=symbols * len(days),
        )
    )
    for month in {d.strftime("%Y%m") for d in days}:
        part = hist.filter(pl.col("trade_date").str.starts_with(month))
        _put(
            home,
            meta,
            "features/" + month,
            part.with_columns(listed=pl.lit(True), is_st=pl.lit(False)),
        )
        _put(
            home,
            meta,
            "daily_basic/" + month,
            part.with_columns(
                circ_mv=pl.when(pl.col("ts_code") == "S000")
                .then(20.0)
                .otherwise(100.0),
                total_mv=pl.lit(200.0),
            ),
        )
    (home / "current.json").write_text(json.dumps(meta))
    return SimpleNamespace(root=tmp_path, cut=days[45], day=days[45].isoformat())


def test_breakout_and_leader_are_independent_of_cap(panel):
    last = line_signals.frames(panel, 3)[-1]
    stock = last["facts"]["S000"]
    assert stock["over"] and stock["rank"] == 1
    assert stock["power"] == 13 and stock["leader"] and stock["spread"] == "broad"
    assert stock["gain13"] == pytest.approx(1.05**13 - 1)
    assert stock["close"] == pytest.approx(2 * 100 * 1.05**45)
    item = next(q for q in last["industries"] if q["name"] == "行业00")
    assert item["rank13"] == 1 and item["rank26"] == 12 and item["early"]
    assert not item["lasting"] and item["candidates"][0] == "S000"
    assert item["breadth"] == 1
    json.dumps(last, allow_nan=False)


def test_no_future_and_revisions_across_queries(panel):
    first = line_signals.frames(panel, 1)[0]
    later = panel.cut + timedelta(weeks=2)
    view = SimpleNamespace(root=panel.root, cut=later, day=later.isoformat())
    other = line_signals.frames(view, 3)
    assert first == other[0]
    thursday = panel.cut + timedelta(days=6)
    short = SimpleNamespace(
        root=panel.root, cut=thursday + timedelta(days=1), day=thursday.isoformat()
    )
    assert other[1] == line_signals.frames(short, 1)[0]
    assert line_signals.revisions(view, 3) == {r["day"]: r["revision"] for r in other}
    path = panel.root / "kline_daily_enriched" / f"date={later}" / "part.parquet"
    pl.read_parquet(path).with_columns(close=pl.lit(5.0)).write_parquet(path)
    assert line_signals.frames(panel, 1)[0] == first
    assert line_signals.revisions(view, 3)[later.isoformat()] != other[-1]["revision"]
    panel.day = later.isoformat()
    with pytest.raises(HTTPException):
        line_signals.frames(panel)


def test_no_float_weights_never_use_total(panel):
    root = panel.root / "research/p0"
    doc = json.loads((root / "current.json").read_text())
    for key, info in list(doc["files"].items()):
        if key.startswith("daily_basic/"):
            frame = pl.read_parquet(root / "objects" / (info["sha256"] + ".parquet"))
            _put(root, doc, key, frame.drop("circ_mv"))
    (root / "current.json").write_text(json.dumps(doc))
    latest = line_signals.frames(panel, 1)[0]
    assert latest["facts"]["S000"]["rank"] == 1
    assert all(
        x["rank13"] is None
        and x["rank26"] is None
        and not x["early"]
        and not x["lasting"]
        for x in latest["industries"]
    )


def test_previous_weights_and_price_coverage():
    sector = np.array([0, 0, 0, 0, 0, 0])
    weights = np.array([60.0, 10.0, 10.0, 10.0, 5.0, 5.0])
    prior = np.full(6, 100.0)
    now = np.array([110.0, 100.0, 100.0, 100.0, 100.0, np.nan])
    calc = line_industry.week_return
    assert calc(sector, weights, prior, now, 1)[0] == pytest.approx(6 / 95)
    assert np.isnan(calc(sector, weights, prior, np.roll(now, 1), 1)[0])
    unknown = weights.copy()
    unknown[5] = np.nan
    assert np.isnan(calc(sector, unknown, prior, now, 1)[0])
    assert np.isnan(calc(sector[:4], weights[:4], prior[:4], now[:4], 1)[0])
    assert np.isnan(
        calc(sector, weights, prior, now * np.array([1, 1, 1, 1, np.nan, 1]), 1)[0]
    )


def test_long_benchmark_keeps_older_weeks_and_missing_endpoints_local(panel):
    before = line_signals.frames(panel, 1)[0]
    strongest = min(before["industries"], key=lambda r: r["rank26"])
    assert strongest["lasting_known"] and strongest["lasting"]
    later = panel.cut + timedelta(weeks=2)
    view = SimpleNamespace(root=panel.root, cut=later, day=later.isoformat())
    file = panel.root / "kline_index_enriched" / f"date={later}" / "part.parquet"
    pl.read_parquet(file).with_columns(symbol=pl.lit("399006.SZ")).write_parquet(file)
    frames = line_signals.frames(view, 3)
    assert frames[0] == before
    assert all(
        not i["early_known"] and not i["lasting_known"]
        for i in frames[-1]["industries"]
    )
    assert all(i["rank26"] for i in frames[-1]["industries"])


def test_relative_rank_and_streak_respect_missing_gains():
    changes = np.full((30, 10), 0.0)
    changes[:, 0] = 0.01
    changes[:, 1] = 0.02
    changes[8, 1] = np.nan
    index = np.full(30, 100.0)
    _, rank, top, known = line_industry._ranks(changes, index, 26)
    assert rank[-1, 0] == 1 and not np.isfinite(rank[-1, 1])
    assert top[-1, 0] and not known[-1, 1]
    assert not np.any(top[-1, 2:])
    index[-1] = 200.0
    assert not line_industry._ranks(changes, index, 26)[2][-1].any()


def test_industry_change_affects_only_the_next_weeks_weight():
    # A company changes sectors on the signal date. Its current gain belongs
    # to the previous week's group, including its previous float weight.
    group = ["A"] * 5 + ["B"] * 5
    pool = pl.DataFrame(
        dict(
            j=range(10),
            l2_name=group,
            circ_mv=[6.0] + [1.0] * 9,
            suspended=[False] * 10,
        )
    )
    next_group = ["B"] + group[1:]
    last = pool.with_columns(l2_name=pl.Series(next_group), circ_mv=pl.lit(1.0))
    close = np.full((40, 10), 100.0)
    close[-1, 0] = 110
    (sectors,) = line_industry.project([pool] * 29 + [last], close, np.ones(40))
    assert sectors["A"]["gain13"] == pytest.approx(0.06)
    assert sectors["B"]["gain26"] == pytest.approx(0.0)
    assert sectors["A"]["breadth"] is None
    assert sectors["B"]["breadth"] == pytest.approx(1 / 6)


def test_same_leader_can_lose_breakout_without_losing_price_strength():
    size = 12
    pool = pl.DataFrame(
        dict(
            symbol=[str(j) for j in range(size)],
            name=[str(j) for j in range(size)],
            j=range(size),
            l1_name=["A"] * size,
            l2_name=["B"] * size,
            l3_code=["C"] * size,
            suspended=[False] * size,
            total_mv=[20.0] * size,
        )
    )
    close = np.full((36, size), 100.0)
    close[:, 0] = 100.0 * 1.05 ** np.arange(36)
    close[-1, 1:7] = 110
    high = close.copy()
    power = np.full(size, 7)

    def observe(members):
        groups = {"B": dict(candidates=[])}
        facts, ready = line_signals._facts(
            members, [close, high, np.ones_like(close), close], power, groups
        )
        assert ready
        return facts["0"], groups["B"]["candidates"]

    x, queue = observe(pool)
    assert x["leader"] is False and x["spread"] is None and "0" in queue
    power[0] = 8
    x, queue = observe(pool)
    assert x["leader"] and x["spread"] == "broad" and x["rank"] == 1
    suspended = pool.with_columns(suspended=pl.col("symbol") == "0")
    assert "0" not in observe(suspended)[1]
    data, ready = line_signals._facts(
        pool.with_columns(total_mv=pl.lit(None, dtype=pl.Float64)),
        [close, high, np.ones_like(close), close],
        power,
        {},
    )
    assert not ready and data["0"]["rank"] is None and data["0"]["leader"]
    # An entirely missing barrier feed must not be frozen as zero breakouts.
    _, ready = line_signals._facts(
        pool,
        [close, np.full_like(close, np.nan), np.ones_like(close), close],
        power,
        {},
    )
    assert not ready
    assert observe(pool.head(9))[0]["leader"] is None
    high[-2, 0] = close[-1, 0] * 1.02
    x, queue = observe(pool)
    assert x["rank"] is None and "0" not in queue and x["above10"] and x["leader"]
    close[-1, 6] = 100
    # Five out of eleven other stocks are up. Counting the subject would be wrong.
    assert observe(pool)[0]["spread"] == "solo"
    narrow = pool.with_columns(l3_code=pl.Series(["C"] * 5 + ["D"] * 7))
    assert observe(narrow)[0]["spread"] == "sparse"


def test_price_participation_does_not_depend_on_column_layout():
    chronological = np.full((40, 10), 6.95)
    tags = np.zeros(10, dtype=int)
    result = line_industry._width(tags, chronological, np.zeros(10, bool), 1)
    other = line_industry._width(
        tags, np.asfortranarray(chronological), np.zeros(10, bool), 1
    )
    assert np.array_equal(result, other)


def test_at_moving_average_is_not_a_break_or_a_recovery(panel):
    for file in (panel.root / "kline_daily_enriched").glob("date=*/part.parquet"):
        df = pl.read_parquet(file)
        df.with_columns(pl.lit(15.0).alias("close")).write_parquet(file)
    last = line_signals.frames(panel, 1)[-1]
    assert last["facts"]["S000"]["above10"] is True
    assert last["facts"]["S000"]["rank"] is None
