import numpy as np
from examples.weekly_desk.backend import strength, lifecycle


def test_position_inclusive_thresholds_do_not_use_previous_close():
    c = np.ones((6, 6)) * 100
    c[-1] = [99, 100, 120, 130, 150, 100]
    opening = c.copy()
    opening[-2:, :4] = c[-2:, :4] / 1.07
    ten = np.full_like(c, 100)
    ten[-1, -1] = np.nan
    rows, tags = strength.position(opening, c + 20, c - 5, c, np.full_like(c, 1.5), ten)
    assert [r["zone"] for r in rows] == [
        "十周线下",
        "守住十周线",
        "偏离较大",
        "追高风险高",
        "远离支撑",
        None,
    ]
    assert rows[3]["rush"] and rows[3]["pair"] and rows[3]["upper"]
    assert rows[4]["rush"] and not rows[4]["pair"]
    opening[-2, 3] = np.nan
    assert not strength.position(opening, c + 20, c - 5, c, c, ten)[0][3]["pair"]
    assert "eligible" not in tags


def test_leadership_truncation_and_incomplete_week():
    rs = np.full((30, 2), 81.0)
    rs[-5, 0] = 70
    rs[-1] = 90
    valid = np.ones_like(rs, bool)
    valid[-4, 1] = False
    rows, flags = strength.leadership(rs, valid)
    assert rows[0] == dict(sustained=True, rising=True, strong13=12, strong26=25)
    assert rows[1]["strong13"] is None and not rows[1]["sustained"]
    smaller = strength.leadership(rs[:-1], valid[:-1])[1]
    for key in flags:
        np.testing.assert_array_equal(flags[key][:-1], smaller[key])


def test_peer_excludes_same_sector_and_today_from_correlation():
    c = np.full((15, 20), 100.0)
    path = 100 + np.sin(np.arange(15))
    c[:, 0] = c[:, 1] = c[:, 10] = path
    sectors = np.tile(np.repeat([0, 1], 10), (15, 1))
    valid = np.ones_like(c, bool)
    keys = list(map(str, range(20)))

    def matches():
        return strength.companions(c, c * 0.9, c.copy(), valid, sectors, keys, {})

    assert matches()["0"]["count"] == 1
    assert matches()["0"]["peers"][0]["symbol"] == "10"
    c[-1, 10] = 200
    assert matches()["0"]["peers"][0]["correlation"] == 1.0
    c[-1, 10] = 99
    assert "0" not in matches()
    c[-1, 10] = 200
    valid[-5, 10] = False
    assert not matches()


def test_out_of_ranking_keeps_first_and_recent_sightings():
    rows = [
        dict(day="a", rank=5, events=["top100", "short"]),
        dict(day="b", rank=None, events=["trend"]),
        dict(day="c", rank=42, events=["top100"]),
    ]
    m = lifecycle.milestones(rows)
    assert m["top100"] == dict(first="a", latest="c", weeks=2)
    assert m["short"]["latest"] == "a" and m["best_rank"] == 5
    assert "sustained" not in m
