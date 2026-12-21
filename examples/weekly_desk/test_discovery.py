"""Exercise the extension through the same managed loader as an installed ZIP."""

import hashlib
import io
import json
from datetime import date, datetime, timedelta
from types import SimpleNamespace

import numpy as np
import polars as pl
import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from app.extensions.contracts import ExtensionContext
from app.extensions.packages import ExtensionPackageStore, start_managed_extensions
from app.extensions.registry import BackendExtensionRegistry
from examples.weekly_desk.backend.extension import (
    complete_friday,
    dated_membership,
    indicators,
    membership,
)
from examples.weekly_desk.build import build

END = date(2025, 6, 27)
API = "/api/extensions/research.weekly-desk/discover"


def test_finished_week_and_no_current_lookahead(tmp_path):
    assert complete_friday(now=datetime(2025, 6, 27, 15, 59)) == END - timedelta(days=7)
    assert complete_friday(date(2099, 1, 1), now=datetime(2025, 6, 27, 16)) == END
    assert complete_friday(END + timedelta(days=4), now=datetime(2025, 7, 2, 17)) == END
    ths = tmp_path / "ths.parquet"
    pl.DataFrame(
        {
            "symbol": ["A", "B"],
            "股票简称": ["甲", "*ST乙"],
            "所属同花顺行业": ["总-细", "总-细"],
        }
    ).write_parquet(ths)
    pool, _ = membership([], "20250627", ths, True)
    assert pool["symbol"].to_list() == ["A"]
    with pytest.raises(HTTPException, match="当前同花顺"):
        membership([], "20250620", ths, False)


def test_historical_industry_and_eligibility():
    df = pl.DataFrame(
        {
            "ts_code": ["A", "B", "C", "D"],
            "listed": [True, True, False, True],
            "is_st": [False, True, False, False],
            "trade_date": ["20250627"] * 4,
        }
    )
    history = pl.DataFrame(
        {
            "ts_code": ["A", "A", "D"],
            "in_date": ["20200101", "20250628", "20200101"],
            "out_date": ["20250627", None, "20250626"],
            "name": ["甲", "甲", "丁"],
            "l1_name": ["旧", "新", "已过期"],
            "l2_name": ["a", "b", "c"],
            "l3_name": ["a", "b", "c"],
            "l3_code": ["1", "2", "3"],
        }
    )
    result = dated_membership(df, history, "20250627").sort("symbol")
    assert result.select("symbol", "l1_name").rows() == [("A", "旧"), ("D", None)]


def test_rps_ties_missing_and_repeated_reclaim():
    close = np.full((50, 5), 100.0)
    close[-1] = [120, 120, 90, np.nan, 120]
    close[-14, 4] = 120
    close[-26:-14, 4] = 90
    close[-13:-1, 4] = 80
    vol = np.ones_like(close)
    vol[[-1, -14], 4] = 1.5
    v = indicators(close, close, vol, close / 2)
    np.testing.assert_allclose(v["rps"], [100, 100, 0, np.nan, 100 / 3])
    assert v["reclaim"].tolist() == v["repeated"].tolist() == [False] * 4 + [True]
    assert v["raw_close"][4] == 60


def fixture_archive(root, dates, extra=None):
    home = root / "research/p0"
    (home / "objects").mkdir(parents=True, exist_ok=True)
    doc = {"end": "20250704", "files": {}}

    def put(key, df):
        buf = io.BytesIO()
        df.write_parquet(buf)
        digest = hashlib.sha256(buf.getvalue()).hexdigest()
        (home / "objects" / (digest + ".parquet")).write_bytes(buf.getvalue())
        doc["files"][key] = {"sha256": digest}

    hist = pl.DataFrame(
        {
            "ts_code": ["A", "B"],
            "in_date": ["20200101"] * 2,
            "out_date": [None, None],
            "name": ["甲", "乙"],
            "l1_name": ["行业"] * 2,
            "l2_name": ["行业"] * 2,
            "l3_name": ["行业"] * 2,
            "l3_code": ["1"] * 2,
        },
        schema_overrides={"out_date": pl.String},
    )
    put("index_member_all/Y", hist)
    put("index_member_all/N", hist.head(0))
    rows = [
        (d.strftime("%Y%m%d"), code, True, False)
        for d in [*dates, *(extra or [])]
        for code in ("A", "B")
    ]
    info = pl.DataFrame(
        rows, schema=["trade_date", "ts_code", "listed", "is_st"], orient="row"
    )
    for month in {d[:6] for d in info["trade_date"]}:
        put(
            "features/" + month,
            info.filter(pl.col("trade_date").str.starts_with(month)),
        )
    (home / "current.json").write_text(json.dumps(doc))


def test_managed_package_scan_holidays_and_cache_invalidation(tmp_path):
    pack = tmp_path / "desk.zip"
    build(pack)
    store = ExtensionPackageStore(tmp_path)
    data = pack.read_bytes()
    preview = store.inspect(data)
    assert not preview["errors"]
    store.install(data, preview["digest"], preview["revision"])
    app = FastAPI()
    registry = BackendExtensionRegistry()
    registry.freeze()
    app.state.extension_registry = registry
    start_managed_extensions(app, ExtensionContext(1, tmp_path, SimpleNamespace()))
    assert app.state.managed_extension_versions == {"research.weekly-desk": "5.29.0+2"}
    assert store.runtime_pages(app.state.managed_extension_versions)[0].enabled
    with TestClient(app) as client:
        assert client.get(API).status_code == 422
        dates = [END - timedelta(weeks=i) for i in range(49, 0, -1)]
        dates.extend([END - timedelta(days=1), END + timedelta(weeks=1)])
        fixture_archive(tmp_path, dates)

        def write(d, value):
            dst = tmp_path / "kline_daily_enriched" / ("date=" + d.isoformat())
            dst.mkdir(parents=True, exist_ok=True)
            pl.DataFrame(
                {
                    "date": [d, d],
                    "symbol": ["A", "B"],
                    "close": [value, 100.0],
                    "raw_close": [value / 2, 50.0],
                    "volume": [3.0, 3.0],
                    "high": [value, 100.0],
                }
            ).write_parquet(dst / "part.parquet")

        for i, d in enumerate(dates):
            write(d, 100.0 + i)
        query = {"as_of": END.isoformat()}
        res = client.get(API, params=query)
        assert res.status_code == 200, res.text
        assert res.headers["cache-control"] == "no-store"
        payload = res.json()
        assert payload["day"] == "2025-06-26"
        quality = payload["quality_v1"]
        assert quality["day"] == payload["day"] and quality["total"] == 1
        assert quality["rows"]["A"]["rank"] == 1
        assert quality["rows"]["A"]["candle"]["upper"] is None
        assert quality["rows"]["B"]["score"] is None
        i = payload["columns"].index("close")
        assert payload["rows"][0][i] == 149
        assert client.get(API, params=query).content == res.content
        write(dates[-2], 150.0)
        reloaded = client.get(API, params=query).json()
        assert reloaded["rows"][0][i] == 150
        assert reloaded["quality_v1"]["rows"]["A"]["path"][-1] == 150
        fixture_archive(tmp_path, dates, extra=[END])
        assert client.get(API, params=query).status_code == 422


def test_weekly_close_history_and_daily_guard():
    from examples.weekly_desk.backend.risk import review_sessions

    days = [END - timedelta(weeks=26 - i) for i in range(27)]
    days.extend(END + timedelta(days=n) for n in (3, 4, 5))
    close = np.array([100.0] * 26 + [150.0, 160.0, 128.0, 155.0])
    before = review_sessions(days[:-2], close[:-2], np.arange(27))
    after = review_sessions(days, close, np.arange(27))
    assert before["weeks"][-1]["guard"]["trigger"] is None
    g = after["weeks"][-1]["guard"]
    assert g["trigger"] == "2025-07-01" and g["peak"] == 160
    assert g["drawdown"] == pytest.approx(155 / 160 - 1)
    assert before["weeks"][:-1] == after["weeks"][:-1]
    custom = review_sessions(days, close, np.arange(27), peak_drop=0.21)
    assert custom["weeks"][-1]["guard"]["trigger"] is None
    assert review_sessions(days, close, np.arange(27)) == after
    close[10] = np.nan
    assert "guard" not in review_sessions(days, close, np.arange(27))["weeks"][-1]


def test_recovery_needs_two_closes_below_and_current_rising_average():
    close = np.full((50, 3), 100.0)
    close[21:] = 120
    close[-3] = 90
    close[-2] = [85, 135, np.nan]
    close[-1] = 145
    vol = np.ones_like(close)
    v = indicators(close, close, vol, close)
    assert v["return_watch"].tolist() == [True, False, False]
    assert not v["twice"].any()
    close[-1] = 80
    v = indicators(close, close, vol, close)
    assert v["twice"].tolist() == [True, False, False]


def test_history_ignores_future_bars_and_does_not_close_midweek(tmp_path):
    from examples.weekly_desk.backend.extension import risk_history

    sym = "001309.SZ"
    dates = [END - timedelta(weeks=i) for i in range(37, -1, -1)]
    dates.extend([END + timedelta(days=x) for x in [3, 4, 7]])
    for day in dates:
        folder = tmp_path / "kline_daily_enriched" / ("date=" + day.isoformat())
        folder.mkdir(parents=True)
        price = 100.0 if day < END else (155.0 if day == END else 120.0)
        pl.DataFrame(
            dict(date=[day], symbol=[sym], volume=[2.0], close=[price])
        ).write_parquet(folder / "part.parquet")
    fixture_archive(tmp_path, dates)
    now = datetime(2025, 7, 4, 12)
    out = risk_history(tmp_path, sym, date(2025, 6, 30), now)
    assert (out["last"], out["week"]) == ("2025-06-30", "2025-06-27")
    assert out["weeks"][-1]["guard"]["trigger"] == "2025-06-30"
    assert risk_history(tmp_path, sym, None, now)["last"] == "2025-07-01"
    assert (
        risk_history(tmp_path, sym, END, now)["weeks"][-1]["guard"]["trigger"] is None
    )
    with pytest.raises(HTTPException):
        risk_history(tmp_path, "../bad", END, now)


def test_agent_weekly_bars_do_not_include_next_week(tmp_path):
    from examples.weekly_desk.backend.extension import risk_history

    sym = "001309.SZ"
    monday = END - timedelta(days=4)
    dates = [END - timedelta(weeks=i) for i in range(37, 0, -1)]
    dates += [monday, END, END + timedelta(days=3)]
    for day in dates:
        folder = tmp_path / "kline_daily_enriched" / ("date=" + day.isoformat())
        folder.mkdir(parents=True)
        price = 99.0 if day < END else (105.0 if day == END else 200.0)
        pl.DataFrame(
            dict(
                date=[day],
                symbol=[sym],
                volume=[2.0],
                amount=[price * 200],
                open=[price - 1],
                low=[price - 3],
                high=[price + 2],
                close=[price],
            )
        ).write_parquet(folder / "part.parquet")
    fixture_archive(tmp_path, dates)
    out = risk_history(tmp_path, sym, END, datetime(2025, 7, 4, 12), include_bars=True)
    row = out["weeks"][-1]
    assert row["day"] == END.isoformat()
    assert [row[k] for k in ("open", "high", "low", "close", "volume", "amount")] == [
        98,
        107,
        96,
        105,
        4,
        40800,
    ]
