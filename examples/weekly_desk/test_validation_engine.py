"""Synthetic session tape. Every execution must follow the close that requested it."""

from dataclasses import replace
from datetime import date, timedelta
import json

import pytest

from examples.weekly_desk.backend import validation_engine as engine
from examples.weekly_desk.backend.validation_data import Quote, Session, _completed

SYM = "600001.SH"
START = date(2025, 1, 3)


def tape(*rows):
    for i, row in enumerate(rows):
        day = START + timedelta(days=i)
        q = replace(
            Quote(
                name="示例",
                close=10.0,
                opening=10.0,
                scale=1.0,
                upper=11.0,
                lower=9.0,
                amount=1e9,
            ),
            **row.get("quote", {}),
        )
        yield Session(
            day,
            row.get("week"),
            row.get("state", "up"),
            row.get("trend", ()),
            row.get("cycle", ()),
            lambda sym, q=q: q,
        )


def simulate(*rows):
    return engine.replay(tape(*rows), START)


def test_deferred_half_upgrades_to_full_and_cannot_fund_same_open():
    result = simulate(
        dict(week=0, trend=(SYM,)),
        dict(quote=dict(blade=True)),
        dict(week=1, quote=dict(opening=9.0, ma10=11.0, blade=True)),
        dict(quote=dict(suspended=True, opening=None, close=None)),
        {},
    )
    for account in result["accounts"]:
        assert account["halves"] == 0 and account["closed"] == 1
        sells = [
            x
            for x in account["events"]
            if x["status"] == "filled" and x["action"] == "exit"
        ]
        assert len(sells) == 1 and sells[0]["signal"] == "2025-01-05"
        assert sells[0]["day"] == "2025-01-07"
        assert account["cash"] == pytest.approx(1e6 + account["trades"][0]["pnl"])
    assert json.dumps(result, allow_nan=False)


def test_no_future_confirm_or_double_protection_and_paired_maturity():
    first = [
        dict(week=0, trend=(SYM,)),
        dict(quote=dict(high=True)),
        dict(quote=dict(high=True)),
        {},
        dict(week=1, quote=dict(confirm=True)),
        dict(week=2, quote=dict(confirm=True)),
        {},
    ]
    result = simulate(*first)
    assert [a["halves"] for a in result["accounts"]] == [0, 1, 1, 0, 1, 1]
    assert result["paired"]["pending"] == 1 and result["paired"]["mature"] == 0
    full = simulate(*first, *[dict(week=w) for w in range(3, 27)])
    assert full["paired"]["mature"] == 1 and full["paired"]["pending"] == 0
    for old, new in zip(result["accounts"], full["accounts"], strict=True):
        assert old["curve"] == new["curve"][: len(first)]
        assert old["events"] == new["events"]
        if old["group"] == "C":
            assert old["trades"][0]["half_signal"] == "2025-01-05"


def test_cycle_and_delisting():
    result = simulate(
        dict(week=0, state="transition", cycle=(SYM,)),
        dict(week=1, quote=dict(blade=True, ma10=11.0, ma24=10.0)),
        dict(quote=dict(delisted=True)),
    )
    for a in result["accounts"]:
        assert a["halves"] == 0 and a["trades"][0]["ret"] == -1
        assert a["trades"][0]["reason"] == "delist"
        assert a["opened"] == 0


def test_partial_week_requires_calendar_confirmation():
    wed = date(2026, 12, 9)
    assert not _completed(wed, {wed: True})
    assert _completed(
        wed, {wed: True, wed + timedelta(days=1): False, wed + timedelta(days=2): False}
    )
    assert not _completed(
        wed, {wed: True, wed + timedelta(days=1): True, wed + timedelta(days=2): False}
    )


def test_empty_first_day_and_rejected_buys():
    single = simulate({})
    assert single["weeks"] == 0
    for a in single["accounts"]:
        assert len(a["curve"]) == 1 and a["cash"] == 1e6 and a["total"] == 0
    bad = simulate(dict(week=0, trend=(SYM,)), dict(quote=dict(opening=11.0)), {})
    for a in bad["accounts"]:
        assert not a["trades"] and not a["pending"]
        assert [e["status"] for e in a["events"]] == ["pending", "rejected"]
        assert a["events"][-1]["reason"] == "limit_up"
    with pytest.raises(ValueError, match="缺少当日"):
        simulate(dict(week=0, trend=(SYM,)), {}, dict(quote=dict(close=None)))


def test_no_reuse_or_undersized_protection():
    tiny = simulate(
        dict(week=0, trend=("688001.SH",), quote=dict(amount=200000.0)),
        dict(quote=dict(blade=True)),
        {},
    )
    linked = tiny["accounts"][2]
    assert linked["trades"][0]["half"] is False
    assert linked["events"][-1]["reason"] == "lot_size"
    crowded = simulate(
        dict(week=0, trend=(SYM, "600002.SH")),
        dict(week=1, quote=dict(ma10=11.0), trend=("600003.SH",)),
        {},
    )
    assert [a["opened"] for a in crowded["accounts"]] == [0, 0, 0, 1, 1, 1]
    assert all(a["events"][-1]["status"] == "filled" for a in crowded["accounts"])


def test_real_archive_replay_prefix_and_limit_gap(tmp_path):
    import hashlib
    import polars as pl
    from examples.weekly_desk.test_swing import _fixture

    days = _fixture(tmp_path)
    raw = tmp_path / "research/weekly-validation-inputs"
    for folder in ("stk_limit", "suspend_d"):
        (raw / folder).mkdir(parents=True)
    reference = tmp_path / "research/p0/current.json"
    pointer = json.loads(reference.read_bytes())
    data = pl.DataFrame(
        dict(ts_code=["A", "B"], name=["甲", "乙"], delist_date=["", ""])
    )
    sha = hashlib.sha256(b"basic").hexdigest()
    data.write_parquet(reference.parent / "objects" / (sha + ".parquet"))
    pointer["files"]["stock_basic/D"] = {"sha256": sha}
    reference.write_text(json.dumps(pointer))
    cal = [days[0] + timedelta(days=i) for i in range((days[-1] - days[0]).days + 1)]
    pl.DataFrame(
        {
            "cal_date": [d.strftime("%Y%m%d") for d in cal],
            "is_open": [int(d in days) for d in cal],
        }
    ).write_parquet(raw / "cal.parquet")
    limits = pl.DataFrame(
        dict(
            ts_code=["A"] * len(days),
            trade_date=[d.strftime("%Y%m%d") for d in days],
            up_limit=[99.0] * len(days),
            down_limit=[10.0] * len(days),
        )
    )
    limits.write_parquet(raw / "stk_limit" / "full.parquet")
    pl.DataFrame(
        schema={
            "ts_code": pl.String,
            "trade_date": pl.String,
            "suspend_type": pl.String,
            "suspend_timing": pl.String,
        }
    ).write_parquet(raw / "suspend_d" / "full.parquet")
    for i, d in enumerate(days):
        name = f"date={d}/part.parquet"
        path = tmp_path / "kline_daily_enriched" / name
        bars = pl.read_parquet(path).with_columns(
            open=pl.col("close"), low=pl.col("close"), amount=pl.lit(1e9)
        )
        bars.write_parquet(path)
        raw_file = tmp_path / "kline_daily" / name
        raw_file.parent.mkdir(parents=True)
        bars.with_columns(
            open=pl.col("raw_close"), close=pl.col("raw_close")
        ).write_parquet(raw_file)
        ix_file = tmp_path / "kline_index_enriched" / name
        ix_file.parent.mkdir(parents=True)
        pl.DataFrame(
            dict(symbol=["000985.CSI"], date=[d], amount=[1e8], close=[100.0 + i])
        ).write_parquet(ix_file)
    a = engine.run(tmp_path, days[-3], days[-3])
    b = engine.run(tmp_path, days[-1], days[-3])
    for before, after in zip(a["accounts"], b["accounts"], strict=True):
        assert before["pending"] and before["curve"] == after["curve"][:1]
        assert before["events"] == after["events"][:1]
        assert after["opened"] == 1
    limits.head(-1).write_parquet(raw / "stk_limit" / "full.parquet")
    with pytest.raises(ValueError, match="涨跌停"):
        engine.run(tmp_path, days[-1], days[-3])


def test_daily_pause_recovers_but_lock_survives_and_partial_week_never_exits():
    # Three 20% entries, raw prices in this tape drop in successive sessions.
    rows = [dict(week=0, trend=(SYM, "600002.SH", "600003.SH")), {}]

    def session(price):
        return dict(
            quote=dict(close=price, opening=price, ma10=20.0, lower=0.01, upper=20.0)
        )

    under_pause = rows + [session(x) for x in (9, 8.1, 7.3, 6.6, 6, 5.4, 4.9)]
    recovered = under_pause + [session(x) for x in (5.3, 5.8)]
    locked = under_pause + [
        session(x) for x in (4.5, 4.1, 3.7, 3.4, 3.1, 3.4, 3.7, 4, 4.4, 4.8, 5.2, 5.6)
    ]
    a = simulate(*under_pause)["accounts"][3]
    b = simulate(*recovered)["accounts"][3]
    z = simulate(*locked)["accounts"][3]
    assert a["paused"] and not a["locked"] and a["opened"] == 3
    assert (
        b["opened"] == 3
        and not b["paused"]
        and b["curve"][: len(under_pause)] == a["curve"]
    )
    assert z["locked"] and z["paused"] and z["curve"][-1]["drawdown"] > -0.30
    assert z["events"] == a["events"]


def test_split_changes_units_only_and_sale_cannot_precede_signal():
    # A two-for-one split changes raw share count and halves the quote.
    a = simulate(
        dict(week=0, trend=(SYM,)),
        {},
        dict(week=1, quote=dict(close=5.0, scale=2.0, ma10=11.0)),
        dict(quote=dict(close=5.0, opening=5.0, lower=4.5, upper=5.5, scale=2.0)),
    )["accounts"][0]
    assert a["curve"][1]["nav"] == a["curve"][2]["nav"]
    buy, sell = [r for r in a["events"] if r["status"] == "filled"]
    assert sell["qty"] == 2 * buy["qty"] and sell["day"] > sell["signal"] > buy["day"]
    assert a["cash"] == pytest.approx(1e6 - a["fees"])
    with pytest.raises(ValueError, match="重复"):
        engine.replay([*tape({}), *tape({})], START)


def test_historical_sensitivity_uses_fresh_ledgers_and_does_not_edit_original_actions():
    from copy import deepcopy
    from examples.weekly_desk.backend import fragility

    rows = [
        dict(week=0, trend=(SYM, "600003.SH", "600002.SH")),
        {},
        dict(week=1, quote=dict(close=20.0)),
    ]
    report = simulate(*rows)
    original = deepcopy(report)
    fragility.replay(report, tape(*rows))
    a = report["accounts"][0]
    before = original["accounts"][0]
    assert a["events"] == before["events"] and a["curve"] == before["curve"]
    info = fragility.describe(a)
    assert info["positive"] == SYM and info["marked"]
    assert info["share"] == pytest.approx(0.5)
    changed = a["sensitivity"]
    assert set(changed) == {"rotate", "reverse", "exclude"}
    assert changed["exclude"]["excluded"] == SYM
    # Third stock is available at the same price. A subtraction would be wrong.
    assert changed["exclude"]["cagr"] == a["cagr"]
    assert changed["reverse"]["cagr"] == a["cagr"]
    with pytest.raises(ValueError, match="缺少交易日"):
        fragility.replay(original, tape(*rows[:-1]))


def test_empty_pause_is_not_every_cash_session_and_nonpositive_total_has_no_share():
    from examples.weekly_desk.backend import fragility

    data = dict(
        nav=800000,
        curve=[
            dict(day=f"d{i}", paused=p, count=n, drawdown=-0.32)
            for i, (p, n) in enumerate(
                [(False, 0), (True, 1), (True, 0), (True, 0), (True, 0)]
            )
        ],
        trades=[dict(pnl=80, symbol=SYM, exit="2026-12-04")],
    )
    got = fragility.describe(data)
    assert got["cash_pause"] == 3 and got["longest"] == 3 and got["cash_since"] == "d2"
    assert got["flat_days"] == 4 and got["pause_days"] == 4
    assert got["share"] is None
    data["curve"].append(dict(day="d5", paused=False, count=0, drawdown=0))
    assert fragility.describe(data)["cash_pause"] == 0
