"""Cross sections, optional close snapshots and history remain independent."""

import json
import os
from datetime import date, datetime

import numpy as np
import polars as pl
import pytest
from fastapi import HTTPException

from examples.weekly_desk.backend import guide_rotation as g
from examples.weekly_desk.test_line_signals import panel  # noqa: F401


def _panel():
    # Three equally sized groups. Only A expands consistently in both amount and breadth.
    codes = [f"{i:06}.SZ" for i in range(30)]
    tags = np.tile(np.repeat(np.arange(3), 10), (63, 1))
    price = np.ones(tags.shape) * 100
    price[-4:, :8] = [[110], [111], [115], [116]]
    price[-4:, 10:20] = 86
    amt = np.full_like(price, 10.0)
    amt[-4:, :10] = 20.0
    return codes, tags, price, amt


def _board(tags, price, amount, sessions=None, floats=None):
    weights = np.ones_like(price) if floats is None else floats
    data = g.panel(
        tags,
        price,
        amount,
        weights,
        [5] * len(price) if sessions is None else sessions,
        3,
    )
    return g.inspect(data, len(price) - 1)


def test_rotation_needs_participation_and_actual_turnover():
    _, a, p, q = _panel()
    result = _board(a, p, q)
    r = result["rows"][0]
    assert r["stage"] == "扩散" and r["persist"] == 4
    assert r["share"] == pytest.approx(0.50)
    assert r["old_share"] == pytest.approx(1 / 3) and r["delta"] == pytest.approx(1 / 6)
    assert r["up"] == 8 and r["valid"] == 10 and r["width"] == pytest.approx(0.8)
    assert r["amount_change"] == pytest.approx(1)
    assert r["relative"] == pytest.approx(0.16)
    assert r["concentration"] == pytest.approx(0.30)
    assert r["crowded"] and not r["caution"]
    assert result["rows"][1]["stage"] == "收缩"
    q[-4:, :] *= 0.45
    changed = _board(a, p, q)["rows"][0]
    assert changed["delta"] > 0 and changed["amount_change"] < 0
    assert changed["stage"] == "分化"
    # A short exchange week can reverse the conclusion after adjusting for trading days.
    assert _board(a, p, q, [5] * 59 + [4] * 4)["rows"][0]["stage"] == "扩散"


def test_history_and_old_leaders_are_cut_off():
    _, a, p, q = _panel()
    p[-17:-4, :10] = np.arange(102, 115)[:, None]
    p[-17, :3] -= 2
    p[-4:, :3] = [80, 93, 90]
    p[-1, 6:10] = 130
    result = _board(a, p, q)
    row = result["rows"][0]
    assert (row["leaders_total"], row["leaders"], row["broken"]) == (3, 3, 3)
    assert row["old_width"] == 1 and row["caution"]
    assert row["old_peak"] == 10 and row["peak"] < 10
    p[-1, 0] = np.nan
    row = _board(a, p, q)["rows"][0]
    assert row["leaders"] == 2 and row["broken"] == 2 and row["leaders_total"] == 3
    assert row["valid"] == 9
    # Earlier snapshots and the relative heat cannot see a later burst.
    full = g.panel(a, p, q, np.ones_like(p), [5] * 63, 3)
    assert g.inspect(full, 58) == _board(a[:59], p[:59], q[:59])


def test_never_infer_zero_from_missing_values_or_reclassifications():
    _, a, p, q = _panel()
    result = _board(a, p, q, floats=np.full_like(q, np.nan))
    assert result["rows"][0]["heat"] is None
    assert result["rows"][0]["crowded"] is None
    q[-1, :2] = np.nan
    assert 0 not in _board(a, p, q)["rows"]
    q[-1, :] = np.nan
    assert not _board(a, p, q)["rows"]
    _, a, p, q = _panel()
    a[-5, :3] = 1
    assert 0 not in _board(a, p, q)["rows"]
    assert not _board(a[-7:], p[-7:], q[-7:])["rows"]


def test_view_pins_week_revision_and_missing_amount(panel):  # noqa: F811
    from examples.weekly_desk.backend import extension

    panel.source = "public"
    panel.stamp = "before"
    panel.version = lambda: "before"
    panel.stocks = {}
    initial = g.read(panel)
    assert initial["status"] == "missing" and not initial["rows"]
    weeks = extension.calendar(panel.root, panel.cut)
    for i, w in enumerate(weeks):
        f = w[-1][1]
        frame = pl.read_parquet(f, hive_partitioning=False)
        amount = np.full(frame.height, 10.0)
        if i >= len(weeks) - 4:
            amount[:10] = 25.0
        frame.with_columns(pl.Series("amount", amount)).write_parquet(f)
    result = g.read(panel)
    assert result["day"] == panel.day and result["source_id"] == "public"
    assert result["covered"] == 12
    first = next(r for r in result["rows"] if r["name"] == "行业00")
    assert first["line"] == "提前观察" and first["stage"] == "扩散"
    assert result["hub"]["status"] == "missing"
    assert json.dumps(result, allow_nan=False)
    first["symbols"].clear()
    clean = g.read(panel)
    assert next(r for r in clean["rows"] if r["name"] == "行业00")["symbols"]
    # Later sessions are not part of either the cache key or observations.
    future = max((panel.root / "kline_daily_enriched").glob("date=*/part.parquet"))
    assert future.parent.name > "date=" + panel.day
    pl.read_parquet(future, hive_partitioning=False).with_columns(
        pl.lit(10**15).alias("amount")
    ).write_parquet(future)
    assert g.read(panel) == clean
    f = weeks[-1][-1][1]
    pl.read_parquet(f, hive_partitioning=False).with_columns(
        pl.lit(2.0).alias("amount")
    ).write_parquet(f)
    assert g.read(panel)["rows"] != result["rows"]
    panel.version = lambda: "newer"
    with pytest.raises(HTTPException) as e:
        g.read(panel)
    assert e.value.status_code == 409


def test_hub_must_be_enabled_closed_and_already_known(tmp_path):
    from app.services.ext_data import ExtConfig, ExtConfigStore, ExtField, PullConfig

    store = ExtConfigStore(tmp_path)
    cfg = ExtConfig(
        id="flow",
        label="示例",
        mode="timeseries",
        fields=[
            ExtField("主力净流入", "float"),
            ExtField("日期"),
            ExtField("采集时间"),
        ],
        pull=PullConfig(
            collector="hub_capital_flow.intraday",
            collector_params={"base_url": "https://private.invalid"},
            enabled=True,
            time_field="采集时间",
            field_map={"net": "主力净流入", "date": "日期"},
        ),
    )
    store.create(cfg)
    home = tmp_path / "ext_data/flow/timeseries/date=2026-12-24"
    home.mkdir(parents=True)
    file = home / "part.parquet"
    day = "2026-12-24"
    as_of = date(2026, 12, 25)
    stamp = f"{day}T15:18:00+08:00"

    def write(phase="收盘", ts=stamp, repeat=False):
        codes = ["000001.SZ", "000001.SZ" if repeat else "000002.SZ"]
        pl.DataFrame(
            {
                "symbol": codes,
                "主力净流入": [3.0, -2.0],
                "日期": [day] * 2,
                "盘次": [phase] * 2,
                "采集时间": [ts] * 2,
            }
        ).write_parquet(file)
        t = datetime.fromisoformat(stamp).timestamp()
        os.utime(file, (t, t))

    write()
    meta, values = g.hub_close(tmp_path, as_of, day)
    assert meta["status"] == "ok" and values == {"000001.SZ": True, "000002.SZ": False}
    assert "private" not in json.dumps(meta)
    t = datetime.fromisoformat("2026-12-25T15:00:01+08:00").timestamp()
    os.utime(file, (t, t))
    assert not g.hub_close(tmp_path, as_of, day)[1]
    for kwargs in (
        {"ts": "2026-12-23T15:28:00+08:00"},
        {"ts": f"{day}T15:02:00+08:00"},
        {"phase": "15:00"},
        {"repeat": True},
    ):
        write(**kwargs)
        assert not g.hub_close(tmp_path, as_of, day)[1]
    write()
    frame = pl.read_parquet(file, hive_partitioning=False)
    frame.with_columns(pl.lit(True).alias("__hub_partial__")).write_parquet(file)
    t = datetime.fromisoformat(stamp).timestamp()
    os.utime(file, (t, t))
    assert not g.hub_close(tmp_path, as_of, day)[1]
    write()
    cfg.pull.enabled = False
    store.upsert(cfg)
    assert not g.hub_close(tmp_path, as_of, day)[1]


def test_heat_rank_has_a_separate_history_and_missing_history_is_not_cold():
    _, a, p, q = _panel()
    q[:, :] = 10
    result = _board(a, p, q)
    for row in result["rows"].values():
        assert (row["heat_weeks"], row["old_heat_weeks"]) == (52, 52)
        assert row["heat"] == 0.5 and row["old_heat"] == 0.5
        assert row["crowded"] is False
    s = _board(a[-32:], p[-32:], q[-32:])["rows"][1]
    assert s["heat"] is None and s["crowded"] is None
    assert _board(a[-33:], p[-33:], q[-33:])["rows"][1]["heat"] == 0.5
    # Threshold on the previous observation still matters after a cooldown.
    row = result["rows"][0] | {
        "old_heat": 0.98,
        "heat": 0.3,
        "peak": 0,
        "old_peak": 1,
        "width": 0.6,
        "old_width": 0.75,
    }
    assert g._classify(row)[1:] == (False, True)
    assert g._classify(row | {"width": 0.61})[2] is False


def test_unclassified_members_stay_in_market_but_other_dates_do_not():
    _, group, price, q = _panel()
    group[:, -10:] = -1
    first = _board(group, price, q)
    assert first["rows"][0]["share"] == pytest.approx(0.5)
    assert set(first["rows"]) == {0, 1}
    group[:, -10:] = -2
    second = _board(group, price, q)
    assert second["rows"][0]["share"] == pytest.approx(2 / 3)
    assert second["rows"][0]["delta"] == pytest.approx(1 / 6)
    assert second["market_valid"] == 20


def test_disabled_hub_does_not_migrate_old_files_or_request_remote_data(tmp_path):
    (tmp_path / "ext_data").mkdir()
    old = tmp_path / "ext_configs.json"
    old.write_text("[]")
    value, _ = g.hub_close(tmp_path, date(2026, 12, 25), "2026-12-24")
    assert value["status"] == "missing"
    assert old.read_text() == "[]" and not list((tmp_path / "ext_data").iterdir())


def test_heat_uses_turnover_and_capital_for_the_same_stocks_only():
    tags = np.tile(np.repeat([0, 1], 100), (8, 1))
    price = np.full(tags.shape, 100.0)
    amount = np.full(tags.shape, 10.0)
    caps = np.full(tags.shape, 100.0)
    # Missing capital on one name plus missing turnover on a different name.
    # Price shares stay observable. Relative turnover compares the intersection.
    caps[:, 0] = np.nan
    amount[:, 1] = np.nan
    tape = g.panel(tags, price, amount, caps, [5] * 8, 2)
    assert tape.mass[-1, 0] == 990
    assert tape.strength[-1, 0] == pytest.approx(1.0)
    # A single large issuer can matter far more than the missing name count.
    amount[:, 0] = 160
    tape = g.panel(tags, price, amount, caps, [5] * 8, 2)
    assert not np.isfinite(tape.strength[-1, 0])
    assert tape.mass[-1, 0] == 1140
