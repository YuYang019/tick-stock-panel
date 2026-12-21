from datetime import date, timedelta

import numpy as np
import polars as pl
import pytest

from examples.weekly_desk.backend import mainlines, quality


def fixture():
    days = [(date(2025, 1, 3) + timedelta(weeks=i)).isoformat() for i in range(25)]
    keys = [f"S{i}" for i in range(50)]
    pool = pl.DataFrame(dict(symbol=keys, l3_name=[str(i // 5) for i in range(50)]))
    close = np.full((25, 50), 100.0)
    close[-4:, :5] = np.array([130, 122, 133, 140])[:, None]
    return days, keys, pool, close


def overview(n=25, mutate=None):
    days, keys, pool, close = fixture()
    index = {d: 100.0 for d in days}
    pools = [pool] * 25
    if mutate:
        mutate(close, pools, index)
    axis = {k: i for i, k in enumerate(keys)}
    markets = dict(weekly=list(index.items())[:n])
    weeks = [[(date.fromisoformat(d), None)] for d in days[:n]]
    groups = quality.directions(pools[n - 1], axis, close[:n], markets, weeks)
    mainlines.enrich(groups, weeks, pools[:n], axis, close[:n], markets)
    return next(r for r in groups if r["name"] == "0")


def test_first_jump_kept_and_later_path_never_reanchors():
    first = overview(22)
    assert first["event"]["age"] == 0 and first["event"]["gain"] == pytest.approx(0.30)
    assert first["event"]["follow"] == [] and first["event"]["state"] == "new"
    assert overview(23)["event"]["state"] == "partial"
    last = overview()
    assert last["gain4"] == pytest.approx(0.40)
    event = last["event"]
    assert event["day"] == first["event"]["day"] and event["state"] == "recovered"
    assert event["follow"][-1]["gain"] == pytest.approx(140 / 130 - 1)
    assert event["follow"][-1]["held"] == 5
    assert event["follow"][0] == overview(23)["event"]["follow"][0]


def test_no_fake_events_or_hold_with_missing_inputs():
    def no_index(c, p, i):
        i.clear()

    assert overview(mutate=no_index)["event"] is None

    def moved(c, p, i):
        p[-1] = p[-1].with_columns(
            pl.when(pl.col("symbol") == "S0")
            .then(pl.lit("1"))
            .otherwise(pl.col("l3_name"))
            .alias("l3_name")
        )

    def gap(c, p, i):
        c[-2, 0] = np.nan

    for mutate in [moved, gap]:
        days, keys, pool, close = fixture()
        pools = [pool] * 25
        mutate(close, pools, {})
        groups = quality.directions(
            pools[-1],
            dict(zip(keys, range(50))),
            close,
            {},
            [[(date.fromisoformat(d), None)] for d in days],
        )
        extra = mainlines.enrich(
            groups,
            [[(date.fromisoformat(d), None)] for d in days],
            pools,
            dict(zip(keys, range(50))),
            close,
            dict(weekly=[[d, 100] for d in days]),
        )
        event = next(r for r in groups + extra if r["name"] == "0")["event"]
        if mutate == gap:
            assert event["state"] == "incomplete"
        else:
            assert event["size"] == 5
            assert event["follow"][-1]["held"] == 5


def test_full_gain_and_burst_have_independent_windows():
    c = np.column_stack(
        [
            100 * 1.01 ** np.arange(36),
            np.full(36, 100.0),
            np.linspace(200, 90, 36),
            np.full(36, np.nan),
        ]
    )
    c[-1, 1] = 150
    c[-1, 2] = 135
    c[-5:, 3] = [100, 100, 100, 100, 160]
    rows = quality.score(c, list("ABCD"))
    assert rows["B"]["percentiles"][2] > rows["A"]["percentiles"][2]
    assert rows["B"]["score"] == pytest.approx(np.mean(rows["B"]["percentiles"]))
    assert rows["D"]["reason"] == "history" and rows["D"]["burst"]["rank"] == 1
    assert rows["C"]["reason"] == "direction" and rows["C"]["burst"]["score"] > 0
    assert quality.score(c, list("ABCD"), {"B"})["B"] == rows["B"]
    c[-2, 3] = np.nan
    assert not quality.score(c, list("ABCD"))["D"].get("burst")


def test_partial_lost_and_sustained_states():
    for path, state in [
        ([130, 129, 135, 120], "partial"),
        ([130, 133, 132, 99], "lost"),
        ([130, 133, 130, 132], "held"),
    ]:

        def move(c, p, i):
            c[-4:, :5] = np.array(path)[:, None]

        item = overview(mutate=move)
        assert item["event"]["state"] == state
        assert item["event"]["follow"][-1]["base_gain"] == pytest.approx(
            path[-1] / 100 - 1
        )


def test_burst_distinguishes_a_new_jump_from_old_strength_and_missing_history():
    x = np.column_stack(
        (
            [100, 100, 100, 100, 130],
            [100, 130, 130, 130, 130],
            [100, 100, 100, 100, 100],
            [100, 100, 100, 95, 90],
            [100, 100, np.nan, 100, 140],
        )
    )
    a = quality.bursts(x, list("ABCDE"))
    assert a["A"]["gain4"] == a["B"]["gain4"]
    assert a["A"]["score"] > a["B"]["score"]
    assert a["A"]["rank"] == 1 and a["A"]["total"] == 4
    assert a["C"]["rank"] is None and a["D"]["score"] == 0
    assert "E" not in a and quality.bursts(x[:4], list("ABCDE")) == {}
