"""Early warnings and personal windows use only completed point-in-time pools."""

import json
from datetime import timedelta
from types import SimpleNamespace

import numpy as np
import polars as pl
import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from examples.weekly_desk.backend import extension, history
from examples.weekly_desk.test_history import CUT, LAST, market  # noqa: F401

API = "/api/extensions/research.weekly-desk/plans"
DEFAULTS = dict(alert_weeks=2, trend_weeks=13, exit_weeks=10, cycle_weeks=24)


def test_plan_early_breakout_and_cooldown():
    symbols = pl.DataFrame({"symbol": list("ABCDEF")}).with_row_index("j")
    pools = [symbols.drop("j")] * 5
    close = np.full((53, 6), 100.0)
    volume = np.ones_like(close)
    close[-1] = [120, 120, 120, 120, 120, 120]
    close[-25, 0] = 112
    close[-7, 0] = 101
    close[-5, 0] = 108  # A was already seen in the last four complete weeks.
    close[-21:-4, 3] = 90  # D is a confirmed trend.
    close[-13:-1, 4] = 80  # E is a confirmed reversal.
    high = close.copy()
    high[-2, 1] = 120  # B equals, but does not exceed the barrier.
    high[-2, 2] = np.nan
    volume[-5, 0] = 1.5
    volume[-1] = 2
    # All six names tie on their 2w return. They should share the best rank.
    close[-3, :4] = close[-3, 5] = 80
    rows = history.plan_rows(symbols, pools, close, high, volume, **DEFAULTS)
    assert rows["alert"].to_list() == [True, False, False, False, False, True]
    assert rows["plan_trend"][3]
    assert rows["alert_fresh"].to_list() == [False] * 5 + [True]
    assert rows["h4"][2] is None
    halted = [p.with_columns(suspended=pl.lit(True)) for p in pools]
    no_trade = history.plan_rows(symbols, halted, close, high, volume, **DEFAULTS)
    assert not no_trade["alert"].any() and not no_trade["plan_trend"].any()
    assert rows["alert_return"][5] == pytest.approx(0.5)
    assert rows["alert_rps"][5] == 100
    # Previous eligibility must come from its own week, not today's membership.
    pools[0] = pools[0].filter(pl.col("symbol") != "A")
    again = history.plan_rows(symbols, pools, close, high, volume, **DEFAULTS)
    assert again["alert_fresh"][0]
    pools[0] = pools[0].head(1)
    with pytest.raises(HTTPException, match="同期报价"):
        history.plan_rows(symbols, pools, close, high, volume, **DEFAULTS)


def test_custom_and_published_trends_stay_out_of_alerts():
    symbols = pl.DataFrame({"symbol": list("ABCD")}).with_row_index("j")
    pools = [symbols.drop("j")] * 5
    close = np.full((53, 4), 90.0)
    close[-10:] = 100
    close[-14, 0] = 80  # A leads over the published 13-week window.
    close[-5, 1] = 80  # B leads over the personal four-week window.
    close[-3] = 90
    close[-1] = 120
    volume = np.ones_like(close)
    volume[-1] = [1.5, 1.5, 1.5, 1.499]
    args = symbols, pools, close, close, volume
    rows = history.plan_rows(*args, **DEFAULTS)
    assert rows["plan_trend"].to_list() == [True, False, False, False]
    assert rows["alert"].to_list() == [False, True, True, False]
    custom = history.plan_rows(*args, **(DEFAULTS | {"trend_weeks": 4}))
    assert custom["plan_trend"].to_list() == [False, True, False, False]
    assert custom["alert"].to_list() == [False, False, True, False]


def test_plans_api_and_source_alignment(market, monkeypatch):  # noqa: F811
    app = FastAPI()
    extension.setup(app)
    monkeypatch.setattr(extension, "_context", SimpleNamespace(data_dir=market))
    before = json.loads(extension.snapshot(market, CUT))
    with TestClient(app) as client:
        query = {"as_of": CUT.isoformat()}
        response = client.get(API, params=query)
        assert response.status_code == 200, response.text
        payload = response.json()
        assert payload["day"] == LAST.isoformat()
        assert payload["source_id"] == before["swing"]["source_id"]
        assert payload["settings"] == DEFAULTS
        assert response.headers["cache-control"] == "no-store"
        rows = [dict(zip(payload["columns"], r, strict=True)) for r in payload["rows"]]
        assert [r["symbol"] for r in rows] == list("ABCDE")
        assert rows[3]["alert_return"] is None and not rows[3]["alert"]
        assert rows[0]["plan_ma"] == (sum(range(54, 63)) + 64) / 10
        assert rows[0]["plan_prev_ma"] == sum(range(53, 63)) / 10
        assert rows[0]["alert_return"] == pytest.approx(64 / 61 - 1)
        assert rows[0]["plan_adv20"] == 100 and rows[1]["plan_adv20"] is None
        custom = dict(alert_weeks=8, trend_weeks=4, exit_weeks=5, cycle_weeks=12)
        with monkeypatch.context() as patch:
            # A new personal window reuses the point-in-time matrices.
            patch.setattr(
                extension,
                "price_arrays",
                lambda *_a, **_kw: pytest.fail("duplicate scan"),
            )
            new = client.get(API, params=query | custom).json()
        assert new["settings"] == custom
        row = dict(zip(new["columns"], new["rows"][0], strict=True))
        assert row["plan_ma"] == (sum(range(59, 63)) + 64) / 5
        assert row["plan_cycle"] == (sum(range(52, 63)) + 64) / 12
        assert row["alert_return"] == pytest.approx(64 / 55 - 1)
        assert row["plan_return"] == pytest.approx(64 / 59 - 1)
        assert json.loads(extension.snapshot(market, CUT)) == before
        for key, value in zip(custom, (1, 27, 21, 11), strict=True):
            assert client.get(API, params={key: value}).status_code == 422

        assert (
            client.get(API, params={"as_of": str(CUT - timedelta(weeks=2))}).status_code
            == 422
        )
        # A quote correction invalidates both the plan inputs and the cached output.
        file = market / "kline_daily_enriched" / f"date={LAST}" / "part.parquet"
        pl.read_parquet(file).with_columns(close=pl.col("close") + 5).write_parquet(
            file
        )
        changed = client.get(API, params=query).json()
        assert changed["source_id"] != payload["source_id"]
        assert (
            changed["rows"][0][changed["columns"].index("plan_ma")]
            == rows[0]["plan_ma"] + 0.5
        )


def test_concept_snapshot_matches_only_dated_concepts(tmp_path):
    root = tmp_path / "research/p0"
    objects = root / "objects"
    objects.mkdir(parents=True)
    files = {}
    for day in ("20250328", "20250430"):
        member = pl.DataFrame(
            {
                "trade_date": [day] * 5 + ["20250531"],
                "ts_code": ["A", "B", "A", "C", "D", "E"],
                "con_code": ["000001.SZ"] * 6,
            }
        )
        index = pl.DataFrame(
            {
                "trade_date": [day] * 5,
                "ts_code": ["A", "B", "C", "E", "F"],
                "idx_type": [
                    "概念板块",
                    "行业板块",
                    "概念板块",
                    "概念板块",
                    "概念板块",
                ],
                "name": ["芯片" + day, "行业", "科技风格", "跨日", "未匹配"],
            }
        )
        for kind, frame in (("dc_index", index), ("dc_member", member)):
            digest = f"{len(files):064x}"
            files[kind + "/" + day] = {"sha256": digest}
            frame.write_parquet(objects / (digest + ".parquet"))
    manifest = root / "current.json"
    manifest.write_text(json.dumps(dict(files=files)))
    assert extension.concept_snapshot(tmp_path, "20250327") is None
    topic = extension.concept_snapshot(tmp_path, "20250404")
    assert topic == dict(
        day="2025-03-28",
        names=["芯片20250328", "科技风格"],
        members={"000001.SZ": [0, 1]},
    )
    assert extension.concept_snapshot(tmp_path, "20250430")["day"] == "2025-04-30"
    files["dc_index/20250430"]["sha256"] = "../invalid"
    manifest.write_text(json.dumps(dict(files=files)))
    assert extension.concept_snapshot(tmp_path, "20250501") is None
