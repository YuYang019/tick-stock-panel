"""Fixed anchors, automatic reviews and upgrades must not affect price selection."""

from datetime import datetime, timedelta, date

import numpy as np
import polars as pl
import pytest

from examples.weekly_desk.backend import (
    line_cycle as cycle,
    line_log as log,
    line_review,
)
from examples.weekly_desk.test_line_log import A, B, frame, stub, view


def panel():
    pool = pl.DataFrame(
        dict(
            j=range(10),
            symbol=[f"{i:06}.SH" for i in range(10)],
            name=list("甲乙丙丁戊己庚辛壬癸"),
            l2_name=["元件"] * 10,
            suspended=[False] * 10,
        )
    )
    prices = np.full((40, 10), 100.0)
    prices[26, :3] = [230, 220, 210]
    prices[-1, :4] = [70, 80, 110, 300]
    return pool, prices


def calculate(pool, px, bm, weak):
    return cycle.calculate(
        {"元件": {"_cycle": dict(weak=weak)}}, px, bm, pool, pool, "2026-06-26"
    )["元件"]


def test_phase_fixes_the_original_three_and_preserves_unavailable_quotes():
    pool, px = panel()
    c = calculate(pool, px, np.arange(40.0, 0.0, -1), False)
    assert c["market"]["weak"] and c["collective"] and c["caution"]
    assert c["known"] and c["anchor"] == "2026-06-26"
    assert [r["name"] for r in c["leaders"]] == ["甲", "乙", "丙"]
    assert c["broken"] == 2 and c["valid"] == 3 and c["count"] == 10
    assert c["leaders"][0]["draw"] == pytest.approx(70 / 230 - 1)
    assert c["leaders"][1]["weak"] is True
    assert c["leaders"][2]["weak"] is False
    px[28, :2] = np.nan
    reported = calculate(pool, px, np.arange(40.0, 0.0, -1), False)
    assert reported["leaders"][0]["draw"] is None
    assert reported["leaders"][0]["name"] == "甲"
    assert not reported["known"] and reported["collective"] is None
    assert not reported["caution"] and reported["median4"] is None
    assert calculate(pool, px, np.arange(40.0, 0.0, -1), True)["caution"]


def test_market_slope_missing_and_ma_boundaries():
    pool, px = panel()
    assert not cycle.market_backdrop(np.ones(24))["weak"]
    assert cycle.market_backdrop(np.ones(23)) is None
    assert cycle.market_backdrop(np.r_[np.nan, np.ones(23)]) is None
    assert cycle.chart(np.r_[np.ones(26), np.nan]) is None
    short = calculate(pool, px[1:], np.ones(39), False)
    assert not short["known"] and not short["leaders"] and not short["anchor"]
    px[26, 0] = 125
    px[-1, 0] = 100
    px[26, 1] = 100
    px[27, 1] = 125
    px[-1, 1] = 100
    px[30:39, 1] = 101.0
    assert cycle._check([(1, "A", "甲", 0), (0, "B", "乙", 1)], px)[1] == 2
    names = cycle._check([(1, "A", "甲", 0), (0, "B", "乙", 1)], px)[0]
    assert not names[0]["weak"] and names[1]["weak"]
    assert "000000.SH" not in cycle.cleared(pool, px)
    assert "000003.SH" in cycle.cleared(pool, px)


def test_industry_uses_trailing_13_including_today_and_no_future():
    r = np.zeros((50, 1))
    gain = np.full((50, 1), -0.1)
    bm = np.ones(50)
    eligible = r.astype(bool)
    known = ~eligible
    eligible[26] = True
    eligible[40] = True

    def signal(i):
        return cycle.industry(r, bm, gain, eligible, known, i, 0)

    assert signal(38)["weak"] and not signal(39)["weak"]
    known[35] = False
    assert signal(39)["weak"] is None
    assert signal(40)["weak"]
    bm[40] = 0.80
    assert signal(40)["weak"] is False
    r[24] = np.nan
    assert signal(40)["series"] is None


def frames():
    result = []
    for i in range(6):
        day = (date(2026, 6, 5) + timedelta(weeks=i)).isoformat()
        x = frame(day, [A, B] if i == 0 else [])
        x["cycles"] = {"通信": dict(known=True, caution=i == 0, anchor="2026-03-06")}
        x["previous_days"] = [v["day"] for v in result[-4:]]
        x["cleared"] = [A] if i > 1 else []
        result.append(x)
    return result


def read_review(series, k=A):
    return log._project(series, {})["history"][0]["reviews"][k]


def test_expiry_and_first_recovery_never_require_another_breakout():
    series = frames()
    assert read_review(series[:1])["state"] == "watch"
    assert read_review(series[:2])["reason"] == "line"
    assert log._project(series[:3], {})["events"][A]["kind"] == "cycleBack"
    assert read_review(series)["day"] == series[2]["day"]
    assert A not in log._project(series, {})["events"]
    series[-1]["cleared"].append(B)
    end = read_review(series, B)
    assert end["state"] == "expired" and end["age"] == 4
    assert end["day"] == series[4]["day"]


def test_missing_and_changed_membership_never_restore_or_mute_price_risk():
    series = frames()[:3]
    series[-1]["facts"][A]["industry"] = "新行业"
    assert read_review(series)["reason"] == "changed"
    series[-1]["cycles"]["通信"]["known"] = False
    assert read_review(series)["state"] == "pending"
    series[-1]["facts"][A]["above10"] = False
    assert log._project(series, {})["events"][A]["kind"] == "risk"
    assert not line_review.valid(
        dict(day="2026-06-19", checks={"2026-06-05": {"age": 6, "items": {}}})
    )


def test_capture_without_viewing_then_restart_and_rebuild_older_record(
    tmp_path, monkeypatch
):
    series = frames()
    stub(monkeypatch, series)

    def save(x):
        assert log.capture(
            view(tmp_path, x["day"]),
            datetime.fromisoformat(x["day"] + "T17:40:00+08:00"),
        )

    for x in series[:3]:
        save(x)
    frozen = {p: p.read_bytes() for p in tmp_path.rglob("*.json")}
    log._saved.cache_clear()
    series[2]["cleared"] = []
    save(series[2])
    result = log.read(view(tmp_path, series[2]["day"]))
    review = result["history"][0]["reviews"][A]
    assert review["state"] == "resumed" and not review["rebuilt"]
    assert all(p.read_bytes() == v for p, v in frozen.items())
    old = log._origin(series[0])
    old.pop("cycles")
    item = log._project(series[:2], {series[0]["day"]: old})["history"][0]
    assert item["source"] == "observed" and item["reviews"][A]["rebuilt"]
    assert "cycles" not in old
    assert (
        log.read(view(tmp_path, series[0]["day"]))["history"][0]["reviews"][A]["age"]
        == 0
    )
