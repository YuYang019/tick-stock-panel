from datetime import date, timedelta
from hashlib import sha256
import json

import numpy as np
import polars as pl

from examples.weekly_desk.backend import quality


def test_dated_valuation_without_future_or_cross_fill(tmp_path):
    folder = tmp_path / "research/p0"
    (folder / "objects").mkdir(parents=True)
    files = {}
    for day, cap in [("20261211", 123456.0), ("20261218", 234567.0)]:
        table = pl.DataFrame(
            dict(
                ts_code=["000001.SZ"],
                trade_date=[day],
                total_mv=[cap],
                pe=[-2.0],
                pb=[float("nan")],
            )
        )
        path = folder / "sample.parquet"
        table.write_parquet(path)
        digest = sha256(path.read_bytes()).hexdigest()
        path.rename(folder / "objects" / (digest + ".parquet"))
        files["daily_basic/" + day] = {"sha256": digest}
    (folder / "current.json").write_text(json.dumps(dict(end="20261218", files=files)))
    v = quality.valuations(tmp_path, "20261211")["000001.SZ"]
    assert v["total_mv"] == 12.3456 and v["pe"] == -2
    assert v["pe_ttm"] is None and v["pb"] is None
    assert not quality.valuations(tmp_path, "20261215")
    assert not quality.valuations(tmp_path, "20261219")


def test_leader_is_excluded_from_breadth_and_no_down_week_is_unknown():
    keys = list("abcdef")
    pool = pl.DataFrame({"symbol": keys, "l3_name": ["A"] * 6})
    weeks = [[(date(2026, 1, 2) + timedelta(weeks=i), None)] for i in range(14)]
    prices = np.full((14, 6), 10.0)
    prices[-1] = [20, 12, 11, 9, 8, np.nan]
    axis = {k: i for i, k in enumerate(keys)}
    (row,) = quality.directions(pool, axis, prices, {}, weeks)
    assert row["leaders"] == list("abc") and row["advancing"] == 2 and row["peers"] == 4
    assert row["down"] == 0 and row["valid"] == 5
    index = {
        "weekly": [[str(w[0][0]), 100 if i < 13 else 98] for i, w in enumerate(weeks)]
    }
    (row,) = quality.directions(pool, axis, prices, index, weeks)
    assert row["down"] == 1 and row["resilient"] == 1
    prices[0, 4] = np.nan
    assert not quality.directions(pool, axis, prices, index, weeks)
