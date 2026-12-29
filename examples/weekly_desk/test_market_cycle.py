"""The three research indices have no authority over the desk's trading gate."""

import json
from datetime import date, timedelta
from types import SimpleNamespace

import polars as pl
import pytest

from examples.weekly_desk.backend import market_cycle


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    pl.DataFrame(data).write_parquet(path)


def tape(root, start=date(2024, 1, 5), count=44, short=False):
    days = [start + timedelta(weeks=i) for i in range(count)]
    if short:
        days[-1] -= timedelta(days=1)
    ix = ("000001.SH", "399006.SZ", "000688.SH", "000680.SH")
    stocks = [
        f"{prefix}{k:04}.{market}"
        for prefix, market in (("60", "SH"), ("68", "SH"), ("30", "SZ"))
        for k in range(10)
    ]
    # Keep all rows in the price source. Status excludes four names, and two
    # more have only 39 valid observations even though they trade on day 44.
    excluded = [f"60010{k}.SH" for k in range(6)]
    codes = stocks + excluded
    for i, day in enumerate(days):
        columns = dict(
            symbol=ix, date=[day] * 4, close=[100.0 + i, 200.0 - i, 50.0 + i, 900.0 - i]
        )
        if i % 2:
            columns["quote_ts"] = [42] * 4
        write(root / "kline_index_enriched" / f"date={day}" / "part.parquet", columns)
        close = [100.0 + i if k < 4 else 200.0 - i for k in range(10)] * 3 + [
            100.0 + i
        ] * 6
        volume = [100] * len(codes)
        close[-1] = None if i == 4 else close[-1]
        if i == 10:
            volume[-2] = 0
        write(
            root / "kline_daily_enriched" / f"date={day}" / "part.parquet",
            dict(symbol=codes, date=[day] * len(codes), close=close, volume=volume),
        )
    stamp = days[-1].strftime("%Y%m%d")
    home = root / "research/p0"
    fields = [f"features/{stamp[:6]}", "index_member_all/Y", "index_member_all/N"]
    files = {field: {"sha256": str(i + 1) * 64} for i, field in enumerate(fields)}
    path = home / "objects" / ("1" * 64 + ".parquet")
    write(
        path,
        dict(
            ts_code=codes,
            trade_date=[stamp] * len(codes),
            listed=[s != excluded[0] for s in codes],
            is_st=[s in excluded[1:3] for s in codes],
            suspended=[s == excluded[3] for s in codes],
        ),
    )
    (home / "current.json").write_text(json.dumps(dict(files=files, end=stamp)))
    return SimpleNamespace(
        root=root, cut=start + timedelta(weeks=count - 1), day=days[-1].isoformat()
    ), days


def test_short_week_dated_pool_suspensions_and_correct_star(tmp_path):
    v, days = tape(tmp_path, short=True)
    later = days[-1] + timedelta(days=7)
    write(
        tmp_path / "kline_index_enriched" / f"date={later}" / "part.parquet",
        dict(date=[later], symbol=["000001.SH"], close=[0.01]),
    )
    data = market_cycle.read(v)
    json.dumps(data, allow_nan=False)
    assert data["day"] == v.day
    assert (data["up"], data["wide"], data["thin"]) == (2, 0, True)
    sh, cy, kc = data["indices"]
    assert [z["state"] for z in (sh, cy, kc)] == ["up", "down", "up"]
    assert [z["total"] for z in (sh, cy, kc)] == [20, 10, 10]
    assert [z["above"] for z in (sh, cy, kc)] == [8, 4, 4]
    assert sh["width"] == pytest.approx(0.4)
    assert (sh["close"], sh["ma40"], sh["prior_ma40"]) == (143, 123.5, 119.5)
    assert (kc["symbol"], kc["close"]) == ("000688.SH", 93)
    assert not hasattr(v, "account")


def test_late_publication_does_not_use_star_backfill(tmp_path):
    v, days = tape(tmp_path, start=date(2020, 7, 17))
    data = market_cycle.read(v)
    sh, cy, kc = data["indices"]
    assert sh["state"] == "up" and cy["state"] == "down"
    assert kc["state"] == "missing" and kc["reason"]
    assert data["up"] is None and data["state"] == "missing"
    assert not data["thin"]


def test_duplicate_missing_then_repaired_only_impact_one_index(tmp_path):
    v, days = tape(tmp_path)
    p = tmp_path / "kline_index_enriched" / f"date={days[2]}" / "part.parquet"
    table = pl.read_parquet(p)
    for frame in (
        pl.concat([table, table[2:3]]),
        table.filter(pl.col("symbol") != "000688.SH"),
    ):
        frame.write_parquet(p)
        data = market_cycle.read(v)
        assert [q["state"] for q in data["indices"]] == ["up", "down", "missing"]
        assert data["state"] == "missing" and data["up"] is None
    table.write_parquet(p)
    assert market_cycle.read(v)["state"] == "up"


def test_quote_or_pool_missing_is_not_weakness(tmp_path):
    v, days = tape(tmp_path)
    (tmp_path / "research/p0/current.json").unlink()
    result = market_cycle.read(v)
    assert result["up"] == 2 and result["wide"] is None and not result["thin"]
    assert all(s["width"] is None for s in result["indices"])
    (tmp_path / "kline_index_enriched" / f"date={days[-1]}" / "part.parquet").unlink()
    assert market_cycle.read(v)["state"] == "missing"


def test_short_history_and_date_mismatch(tmp_path):
    v, _ = tape(tmp_path, count=40)
    item = market_cycle.read(v)
    assert item["state"] == "missing" and item["up"] is None
    assert item["indices"][2]["width"] == pytest.approx(0.4)
    v.day = "2019-03-01"
    assert market_cycle.read(v)["state"] == "missing"


def test_sparse_board_keeps_index_direction_without_claiming_narrow_breadth(tmp_path):
    v, _ = tape(tmp_path)
    status = tmp_path / "research/p0/objects" / ("1" * 64 + ".parquet")
    rows = pl.read_parquet(status).rename({"suspended": "is_suspended"})
    rows.with_columns(
        is_suspended=pl.col("is_suspended") | (pl.col("ts_code") == "680000.SH")
    ).write_parquet(status)
    data = market_cycle.read(v)
    sh, cy, kc = data["indices"]
    assert (sh["total"], cy["total"], kc["total"]) == (19, 10, 9)
    assert sh["width"] == pytest.approx(7 / 19)
    assert kc["width"] is None
    assert data["up"] == 2 and data["wide"] is None and data["thin"] is None


def test_equal_lines_are_neutral_and_equal_half_is_not_a_majority(tmp_path):
    v, days = tape(tmp_path)
    for day in days:
        ix = tmp_path / "kline_index_enriched" / f"date={day}" / "part.parquet"
        pl.read_parquet(ix).with_columns(
            close=pl.when(pl.col("symbol") == "000688.SH")
            .then(100.0)
            .otherwise(pl.col("close"))
        ).write_parquet(ix)
    stock = tmp_path / "kline_daily_enriched" / f"date={v.day}" / "part.parquet"
    pl.read_parquet(stock).with_columns(
        close=pl.when(pl.col("symbol").is_in(["600004.SH", "680004.SH", "300004.SZ"]))
        .then(999.0)
        .otherwise(pl.col("close"))
    ).write_parquet(stock)
    data = market_cycle.read(v)
    assert data["indices"][-1]["state"] == "mixed"
    assert all(row["width"] == 0.5 for row in data["indices"])
    assert (data["state"], data["wide"], data["thin"]) == ("mixed", 0, False)
