from datetime import date, timedelta

import numpy as np

from examples.weekly_desk.backend import patterns as pt


def sample(n):
    days = tuple(str(date(2020, 1, 1) + timedelta(days=i)) for i in range(n))
    bars = np.tile([10.0, 10.3, 9.7, 10.0, 100.0, 40_000_000.0], (n, 1))
    return days, bars


def test_real_daily_pen_signals_are_first_visible_at_cutoff_not_at_low():
    days, bars = sample(450)
    c = 100 * np.exp(np.random.default_rng(9).normal(0, 0.03, len(days)).cumsum())
    bars[:, :4] = np.array([c, 1.01 * c, 0.99 * c, c]).T
    events = list(pt.chan_events(days, bars))
    assert {e["kind"] for e in events} == {"c1", "c2", "c3"}
    for kind in ["c1", "c2", "c3"]:
        e = next(e for e in events if e["kind"] == kind)
        t = days.index(e["day"])
        assert e["anchor"] < e["day"] and e["delay"] == 1
        assert e["zone"][2] < e["zone"][3]
        assert e["points"][-1][0] == e["anchor"]
        assert all(p[0] < e["day"] for p in e["points"])
        assert e not in list(pt.chan_events(days[:t], bars[:t]))
        assert e in list(pt.chan_events(days[: t + 1], bars[: t + 1]))
        if kind == "c1":
            assert e["strength"] <= 1
        if kind == "c2":
            assert e["prior"] < e["anchor"] and e["low"] > e["level"]
        if kind == "c3":
            assert e["level"] == e["zone"][3] and e["low"] >= e["level"]


def test_vcp_requires_two_confirmed_contractions_dry_volume_and_first_break():
    days, bars = sample(150)
    c = np.interp(
        np.arange(150),
        [0, 95, 106, 115, 124, 131, 138, 144, 148, 149],
        [55, 85, 104, 85, 105, 93, 106, 100, 104, 109],
    )
    bars[:, :4] = np.array([c, c + 0.1, c - 0.1, c]).T
    bars[-6:-1, 4] = 50
    bars[-1, 4] = 200
    e = pt.contraction(days, bars, 149)
    assert e["depths"] == sorted(e["depths"], reverse=True)
    assert len(e["depths"]) == 3
    assert e["dry"] < 1 and e["volume"] > 1.5
    assert e["level"] == 106.1
    assert pt._summarize(days, bars, [139])[0][0]["kind"] == "vcp"
    for s, v in [(-1, 80), (slice(-6, -1), 150)]:
        other = bars.copy()
        other[s, 4] = v
        assert not pt.contraction(days, other, 149)
    earlier = bars.copy()
    earlier[148, :4] = [107, 108, 106, 107]
    assert not pt.contraction(days, earlier, 149)
    assert not pt._summarize(days, bars, [138])[0]
    bars[-15, 3] = np.nan
    assert not pt._summarize(days, bars, [139])[0]


def test_box_boundaries_frozen_for_spring_test_sos_lps():
    days, bars = sample(152)
    bars[125, :5] = [9.7, 10.1, 9.4, 9.9, 150]
    bars[129, :5] = [9.5, 9.91, 9.41, 9.85, 50]
    bars[140, :5] = [10.2, 11, 10.2, 10.8, 260]
    bars[141:145, :5] = [10.6, 10.9, 10.5, 10.7, 100]
    bars[145, :5] = [10.35, 10.61, 10.29, 10.55, 50]
    events = list(pt.price_volume(days, bars))
    types = {e["kind"]: e for e in events}
    assert set(types) == {"spring", "test", "sos", "lps"}
    assert types["test"]["level"] == 9.4
    assert types["test"]["prior"] == days[125]
    assert types["lps"]["level"] == 10.3
    assert types["lps"]["prior"] == days[140]
    for e in events:
        n = days.index(e["day"]) + 1
        assert e in list(pt.price_volume(days[:n], bars[:n]))
        assert e["zone"][1] < e["day"]
    bars[142, :4] = [10.35, 10.6, 9.6, 9.85]
    assert not any(e["kind"] == "lps" for e in pt.price_volume(days, bars))


def test_watch_windows_are_dated_and_exclude_legacy_and_same_day():
    days, _ = sample(50)
    current = pt.priority_snapshot.VERSION
    frames = {
        days[i]: dict(selected=[str(i)], version=current) for i in (34, 35, 44, 49)
    }
    frames[days[39]] = dict(version="priority-2", selected=["legacy"])
    keys, missing = pt._active_entries(days, frames)
    assert keys == {"35": [35], "44": [44]}
    assert missing == 1
