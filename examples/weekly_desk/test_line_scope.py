"""Frozen theme membership, overlapping samples and completion boundaries."""

from examples.weekly_desk.backend import line_scope as scope, line_pulse as pulse


def test_exclude_style_not_industries():
    assert scope.style("近期新高") and scope.style("昨日涨停")
    assert not scope.style("某设备")


def test_no_replacement_from_later_membership():
    groups = [
        dict(name="甲", kind="概念", keys=list(range(18)), leaders=[3, 1]),
        dict(name="乙", kind="概念", keys=list(range(3, 20)), leaders=[3]),
        dict(name="丙", kind="概念", keys=list(range(7, 21)), leaders=[18]),
    ]
    pairs = pulse.pairs(groups)
    assert pairs == [(0, 1)]
    assert len(groups[0]["keys"]) == 18
    assert pulse.pairs([groups[0], dict(groups[1], leaders=[])]) == []


def test_decline_is_not_a_fresh_breakout():
    m = dict(week=2, live=4, total=10, up=9, active=2, high=0, share=False, valid=10)
    assert pulse.phase(m, True) == "反弹"
    assert pulse.phase(m, False) == "分化"
    assert pulse.phase(dict(m, active=8, high=2, share=True), False) == "扩散"
    assert pulse.phase(dict(m, valid=4), False) == "待补"


def test_industry_without_concepts_and_no_top_level_gate():
    from types import SimpleNamespace

    v = SimpleNamespace(stocks={"X": {"l3_name": "机床"}}, concepts_for=lambda k: None)
    assert scope._groups(v, ["X"]) == {("三级行业", "机床"): {"X"}}
    rows = {
        str(i): dict(
            ma=8,
            width=[1] * 5,
            gain=0.3,
            quarter=0.2,
            lead=i < 3,
            peak=True,
            streak=i,
            power=9,
            recent=10,
            prior=4,
        )
        for i in range(10)
    }
    groups = {
        ("三级行业", "细分"): set(rows),
        ("三级行业", "小组"): set(list(rows)[:9]),
    }
    found = scope.select(groups, rows, 200, 200)
    assert len(found) == 1
    assert found[0]["leaders"] == ["2", "1", "0"]
    assert scope.select(groups, rows, 100, 300) == []
    for r in list(rows.values())[:2]:
        r["recent"] = None
    assert scope.select(groups, rows, 200, 200) == []


def sample():
    rows = {
        str(i): dict(
            last=10,
            raw=10,
            ma=9,
            high=11,
            streak=3,
            lead=True,
            recent=200,
            gain=0.1,
            width=[0, 0, 0, 1, 1],
        )
        for i in range(10)
    }
    group = dict(
        name="组",
        kind="概念",
        weak=False,
        keys=list(rows),
        leaders=list(rows),
        share=0.1,
    )
    return dict(
        day="2026-12-25",
        concept_day="2026-12-25",
        weeks=["2026-11-27", "2026-12-04", "2026-12-11", "2026-12-18", "2026-12-25"],
        groups=[group],
        rows=rows,
        flagged={},
        total=20000,
        sessions=20,
        universe=list(rows),
    )


def test_new_day_preserves_cohort_and_corrects_adjustment_without_mutation():
    from copy import deepcopy

    snap = sample()
    orig = deepcopy(snap)
    # A later split halves adjusted prices including Friday. Raw history stays put.
    prior = {k: (5, 10, 11) for k in snap["rows"]}
    day1 = {k: (6, 6, 25) for k in snap["rows"]}
    week = pulse._public(snap, [], None, None)
    assert week["follow"] is None and "change" not in week["stocks"]["0"]
    now = pulse._public(snap, [prior, day1], "2026-12-28", None)
    g = now["bundles"][0][0]
    assert g["change"] == "首次扩散" and g["stats"]["high"] == 10
    assert now["stocks"]["0"]["level"] == 5.5
    day2 = dict(day1)
    day2["0"] = (5.3, 5.3, 25)
    del day2["9"]
    after = pulse._public(snap, [prior, day1, day2], "2026-12-29", None)
    assert after["stocks"]["0"]["lost"]
    assert after["stocks"]["9"]["price"] is None
    assert "change" not in after["bundles"][0][0]
    assert after["bundles"][0][0]["stats"]["valid"] == 9
    assert snap == orig


def test_original_leaders_recover_only_once_after_leaving_theme():
    seed = sample()
    seed["flagged"] = {"0": "行业"}
    seed["groups"][0]["leaders"] = ["0"]
    saved = {seed["day"]: {"scope": seed}}
    latest = dict(
        day="2027-01-08",
        previous_days=[seed["day"], "2026-12-31"],
        cleared=["0"],
        facts={"0": {"industry": "行业", "above10": True}},
        cycles={"行业": {"known": True, "caution": False}},
    )
    history = pulse.archive(None, saved, [latest])
    r = history[0]["values"]["0"]
    assert (
        r["price"] == 10
        and r["review"]["state"] == "resumed"
        and r["review"]["age"] == 2
    )
    saved["2026-12-31"] = {
        "checks": {seed["day"]: {"age": 1, "items": {"0": "resume"}}}
    }
    r = pulse.archive(None, saved, [latest])[0]["values"]["0"]
    assert r["review"]["age"] == 1


def test_compact_history_keeps_leader_basis_and_rejects_future_sample():
    v = sample()
    v["groups"][0]["leaders"] = ["600000.SH"]
    v["groups"][0]["keys"] = [f"60000{k}.SH" for k in range(10)]
    v["rows"] = {f"60000{k}.SH": r for k, r in v["rows"].items()}
    v["universe"] = list(v["rows"])
    assert scope.retained(v, v["day"], False) == v
    old = scope.retained(v, v["day"], True)
    assert old["rows"] == {"600000.SH": dict(raw=10, last=10, high=11)}
    assert len(v["rows"]) == 10
    v["concept_day"] = "2026-12-29"
    assert scope.retained(v, v["day"], False) is None


def test_personal_focus_filters_style_and_stale_concepts_at_read_time():
    for label in [
        "红利股",
        "券商金股",
        "权重股",
        "价值股",
        "HS300_",
        "中特估",
        "行业龙头",
        "超级品牌",
    ]:
        assert scope.style(label)
    seed = sample()
    seed["concept_day"] = "2026-12-18"
    seed["groups"].append(dict(seed["groups"][0], kind="三级行业", name="机床"))
    out = pulse._public(seed, [], None, None)
    assert [g[0]["name"] for g in out["bundles"] if g[0].get("focus")] == ["机床"]


def test_focus_confirms_only_as_of_each_session_and_keeps_earlier_event():
    seed = sample()
    week = {k: (10, 10, 12) for k in seed["rows"]}
    split = {k: (10.5, 10.5, 15) for k in week}
    move = {k: (12, 12, 25) for k in week}
    rollback = {k: (8, 8, 4) for k in week}
    dates = ["2026-12-28", "2026-12-29", "2026-12-30"]

    def checks(quotes):
        days = dates[: len(quotes) - 1]
        out = pulse._public(seed, quotes, days[-1] if days else None, None, days)
        return out["bundles"][0][0]["focus"]["checks"]

    assert checks([week]) == []
    assert checks([week, split]) == []
    hits = checks([week, split, move])
    assert len(hits) == 1 and hits[0]["day"] == dates[1]
    assert hits[0]["codes"]["0"]["level"] == 11
    assert checks([week, split, move, rollback]) == hits
    seed["groups"][0]["weak"] = True
    assert "focus" not in pulse._public(seed, [], None, None)["bundles"][0][0]


def test_focus_requires_expanding_intersection_and_expanding_origin():
    core = dict(leaders=["a", "b"], kind="交集", weak=False)
    group = dict(name="样本", leaders=["a", "b", "outside"], kind="概念", weak=False)
    data = {k: dict(price=12, high=True, level=11, ratio=1.4) for k in group["leaders"]}
    data["b"]["ratio"] = 1
    data["a"]["high"] = False
    for active in [(False, True), (True, False), (True, True)]:
        first = dict(core, _spread=[active[0]])
        parent = dict(group, _spread=[active[1]])
        pulse._focus([first, parent], ["2026-12-29"], [(data, 100)], True)
        hits = first["focus"]["checks"]
        assert bool(hits) == all(active)
        if hits:
            assert list(hits[0]["codes"]) == ["outside"]
        assert "_spread" not in first and "_spread" not in parent
