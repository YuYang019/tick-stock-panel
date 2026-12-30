"""Public evidence must not change a frozen cohort, a representative or its first confirmation."""

from copy import deepcopy
from datetime import date, timedelta
from hashlib import sha256
import json
from types import SimpleNamespace

import numpy as np
import polars as pl
from examples.weekly_desk.backend import extension, line_log
from examples.weekly_desk.backend import line_pulse as pulse
from examples.weekly_desk.backend import line_scope as scope
from examples.weekly_desk.test_history import CUT, LAST, market  # noqa: F401
from examples.weekly_desk.test_line_log import frame, stub, view
from examples.weekly_desk.test_line_scope import sample


def _object(root, key, table, files):
    path = root / key.split("/")[0]
    table.write_parquet(path)
    digest = sha256(path.read_bytes()).hexdigest()
    path.rename(root / "objects" / (digest + ".parquet"))
    files[key] = {"sha256": digest}


def test_catalogue_counts_before_inner_join_and_filters(tmp_path):
    root = tmp_path / "research/p0"
    (root / "objects").mkdir(parents=True)
    files = {}
    # 同名 A、B 仍是两个来源代码。C 只有跨日及非法股票，风格组 F 也计入覆盖核查。
    for stamp in ("20261225", "20261230"):
        _object(
            root,
            "dc_index/" + stamp,
            pl.DataFrame(
                dict(
                    trade_date=[stamp] * 6,
                    ts_code=["A", "B", "C", "D", "E", "F"],
                    idx_type=["概念板块"] * 4 + ["行业板块", "概念板块"],
                    name=["甲", "甲", "缺失", "  ", "其他", "龙虎榜"],
                )
            ),
            files,
        )
        _object(
            root,
            "dc_member/" + stamp,
            pl.DataFrame(
                dict(
                    trade_date=[stamp] * 6 + ["20270115"],
                    ts_code=["A", "A", "B", "C", "F", "E", "C"],
                    con_code=[
                        "600000.SH",
                        "600000.SH",
                        "920123.BJ",
                        "bad",
                        "300000.SZ",
                        "000001.SZ",
                        "600001.SH",
                    ],
                )
            ),
            files,
        )
    (root / "current.json").write_text(json.dumps({"files": files}))
    metadata, info = extension.concept_catalogue(tmp_path, "20261225")
    assert metadata == extension.concept_snapshot(tmp_path, "20261225")
    assert info["codes"]["甲"] == ["A", "B"]
    assert info["coverage"] == dict(
        expected=4,
        covered=3,
        missing=1,
        as_of="2026-12-25",
        source_id=info["coverage"]["source_id"],
        status="partial",
    )
    assert info["coverage"]["source_id"]
    assert (
        extension.concept_catalogue(tmp_path, "20261229")[1]["coverage"]["status"]
        == "stale"
    )
    assert extension.concept_catalogue(tmp_path, "20261220") == (None, None)


def _pulse_sample():
    snap = sample()
    snap["groups"][0]["leaders"] = ["0", "1"]
    snap["groups"].append(dict(snap["groups"][0], name="乙", leaders=["0", "2"]))
    snap["groups"][0]["scope_id"] = "dc:A"
    snap["groups"][1]["scope_id"] = "dc:B"
    return snap


def test_joint_distinguishes_previous_date_from_original_leaders_and_missing_quotes():
    snap = _pulse_sample()
    snap["rows"]["9"]["high"] = None
    original = deepcopy(snap)
    days = ["2026-12-28", "2026-12-29"]
    anchor = {k: (10, 10, 20) for k in snap["rows"]}
    day1 = {k: (12, 12, 11) for k in anchor}
    day1["0"] = (11, 11, 11)  # at the high
    day1["3"] = (12, 12, 10)  # at the four-week daily average
    day1["7"] = (12, 12, None)
    day2 = {k: (12, 12, 30) for k in anchor}
    day2["1"] = (9, 9, 30)
    day2["2"] = (12, 12, 8)
    day2["4"] = (10, 10, 9)
    del day2["5"]
    weekly = pulse._public(snap, [], None, {})
    one = pulse._public(snap, [anchor, day1], days[0], {}, days[:1])
    two = pulse._public(snap, [anchor, day1, day2], days[1], {}, days)
    weekly_group = weekly["bundles"][0][0]
    assert weekly_group["joint"] is None
    assert weekly["coverage"]["status"] == "unknown"
    assert weekly_group["first_in_4w"] is None
    changes = one["bundles"][0][0]["joint"]
    assert changes["previous"] is changes["added"] is changes["exited"] is None
    assert changes["hits"] == ["1", "2", "4", "5", "6", "8"]
    common, first, second = two["bundles"][0]
    assert common["scope_id"] == weekly_group["scope_id"]
    assert len({g["scope_id"] for g in (common, first, second)}) == 3
    joint = common["joint"]
    assert joint["previous"] == days[0]
    assert joint["previous_hits"] == changes["hits"]
    assert joint["hits"] == ["0", "3", "6", "8"]
    assert joint["outside"] == ["3", "6", "8"]
    assert joint["added"] == ["0", "3"]
    assert joint["exited"] == ["1", "2", "4"]
    assert joint["exit_reasons"] == {"1": "price", "2": "volume", "4": "both"}
    assert joint["comparable"] == joint["paired"] == ["0", "1", "2", "3", "4", "6", "8"]
    assert "5" not in joint["exited"]
    assert snap == original


def test_membership_and_intersection_identity_survive_reordering_and_renaming():
    s = _pulse_sample()
    first = pulse._public(s, [], None, {})["bundles"][0]
    s["groups"].reverse()
    s["groups"][0]["name"] = "同一代码的新名"
    second = pulse._public(s, [], None, {})["bundles"][0]
    assert [g["scope_id"] for g in first] == [second[i]["scope_id"] for i in (0, 2, 1)]
    assert first[0]["scope_id"] not in (first[1]["scope_id"], first[2]["scope_id"])
    s["groups"][1]["scope_id"] = "dc:other"
    assert (
        pulse._public(s, [], None, {})["bundles"][0][0]["scope_id"]
        != first[0]["scope_id"]
    )


def test_first_in_four_weeks_uses_each_dated_pool(monkeypatch):
    anchor = date(2026, 12, 25)
    timeline = [anchor - timedelta(weeks=k) for k in range(25, -1, -1)]
    timeline[-2] -= timedelta(days=1)  # not all weeks end on a Friday
    symbols = [f"{i:06}.SZ" for i in range(21)]
    stocks = {
        v: dict(l3_name="甲" if i < 10 else "乙", l3_code="A" if i < 10 else "B")
        for i, v in enumerate(symbols[:20])
    }
    v = SimpleNamespace(
        stocks=stocks,
        cut=anchor,
        root=None,
        day=str(anchor),
        snap={},
        concepts=None,
        concepts_for=lambda k: None,
    )
    latest = dict(
        day=str(anchor),
        facts={
            k: dict(gain13=0.5, industry="行业", leader=False, power=0) for k in stocks
        },
        cycles={},
        revision="test",
        benchmark=[(1 - 0.01 * i) for i in range(27)],
    )
    frames = [latest] * 4
    pools = []
    for j in range(5):
        pool = pl.DataFrame(
            {
                "symbol": symbols[:20],
                "l3_name": ["甲"] * 10 + ["乙"] * 10,
                "l3_code": ["A"] * 10 + ["B"] * 10,
            }
        )
        pools.append(pool)
    price = np.tile(np.arange(1, 27, dtype=float)[:, None], (1, 21))
    amount = np.full_like(price, 10.0)
    amount[-1, :10] = 20.0
    amount[-2, 20] = 250.0

    def tape(weeks, axis, **kwargs):
        idx = [symbols.index(k) for k in axis["symbol"]]
        q = price[:, idx]
        return q, q, q, q, q, amount[:, idx]

    from examples.weekly_desk.backend import history

    monkeypatch.setattr(
        extension, "calendar", lambda *a, **k: [[(d, None)] for d in timeline]
    )
    monkeypatch.setattr(extension, "price_arrays", tape)
    monkeypatch.setattr(history, "_pools", lambda *a, **k: pools)
    active = scope.freeze(v, frames)
    a = active["groups"][0]
    assert a["name"] == "甲" and a["first_in_4w"] is True
    assert active["coverage"]["status"] == "missing"
    g = pulse._public(active, [], None, {})["bundles"][0][0]
    assert g["past"]["weeks_above"] == 4
    assert g["past"]["down_weeks"] == g["past"]["beat_weeks"] == 13
    # An old constituent with high turnover was subsequently delisted. It must
    # still affect the previous Thursday's selection and market denominator.
    pools[-2] = pools[-2].vstack(
        pl.DataFrame({"symbol": [symbols[20]], "l3_name": ["甲"], "l3_code": ["A"]})
    )
    amount[-1, :10] = 60.0
    assert scope.freeze(v, frames)["groups"][0]["first_in_4w"] is False
    pools[-2] = pools[-2].head(19)
    amount[-4, 0:2] = np.nan
    assert not any(g["name"] == "甲" for g in scope.freeze(v, frames)["groups"])
    amount[-4, :] = 10.0
    amount[-12, :2] = np.nan
    assert scope.freeze(v, frames)["groups"][0]["first_in_4w"] is None

    def fail(*args, **kwargs):
        raise OSError("missing")

    monkeypatch.setattr(history, "_pools", fail)
    assert scope.freeze(v, frames)["groups"][0]["first_in_4w"] is None


def test_no_lookahead_from_rebuilt_membership_and_old_archive_remains_immutable(
    monkeypatch,
):
    hist = sample()
    hist["groups"][0].update(kind="三级行业", name="甲")
    source = deepcopy(hist)
    current = deepcopy(hist)
    current["groups"][0].update(first_in_4w=True, scope_id="sw3:A")
    current["coverage"] = dict(
        status="complete",
        as_of=hist["day"],
        source_id="test",
        expected=2,
        covered=2,
        missing=0,
    )
    entry = {hist["day"]: dict(scope=hist, input_id="v1")}
    frames = [dict(revision="v1")]
    v = SimpleNamespace(day=hist["day"])
    monkeypatch.setattr(scope, "freeze", lambda *a: current)
    snap = scope.resolve(v, frames, entry)
    assert snap["groups"][0]["first_in_4w"] is True
    assert pulse._public(snap, [], None, {})["coverage"]["status"] == "unknown"
    assert hist == source
    frames[-1]["revision"] = "v2"
    assert scope.resolve(v, frames, entry)["groups"][0].get("first_in_4w") is None
    assert hist == source


def test_optional_catalogue_recovery_invalidates_both_caches(market, monkeypatch):  # noqa: F811
    root = market / "research/p0"
    stamp = LAST.strftime("%Y%m%d")
    file = root / "current.json"
    manifest = json.loads(file.read_bytes())
    _object(
        root,
        "dc_index/" + stamp,
        pl.DataFrame(
            dict(trade_date=[stamp], ts_code=["X"], idx_type=["概念板块"], name=["甲"])
        ),
        manifest["files"],
    )
    _object(
        root,
        "dc_member/" + stamp,
        pl.DataFrame(dict(trade_date=[stamp], ts_code=["X"], con_code=["600000.SH"])),
        manifest["files"],
    )
    file.write_text(json.dumps(manifest))
    member = (
        root
        / "objects"
        / (manifest["files"]["dc_member/" + stamp]["sha256"] + ".parquet")
    )
    tmp = member.with_suffix(".pending")
    member.rename(tmp)
    snapshot = json.loads(extension.snapshot(market, CUT))
    assert snapshot["concepts"] is None
    member = tmp.rename(member)
    complete = json.loads(extension.snapshot(market, CUT))
    assert complete["concept_metadata"]["coverage"]["status"] == "complete"
    assert complete["swing"]["source_id"] == snapshot["swing"]["source_id"]
    active = view(market, str(LAST))
    stub(monkeypatch, [frame(str(LAST), ["300502.SZ"])])
    calls = []

    def recorded(v, frames, entries):
        calls.append(v.snap["concept_metadata"])

    monkeypatch.setattr(scope, "resolve", recorded)
    active.snap = snapshot
    line_log.read(active)
    active.snap = complete
    line_log.read(active)
    line_log.read(active)
    assert calls == [None, complete["concept_metadata"]]


def test_old_scope_context_is_optional_and_excludes_uncertain_evidence():
    snap = sample()
    snap["coverage"] = dict(
        status="complete",
        source_id="inconsistent",
        as_of=snap["day"],
        expected=5,
        covered=5,
        missing=2,
    )
    snap["groups"][0].update(kind="三级行业", first_in_4w="yes")
    snap["benchmark"] = [0.0] * 14
    for r in snap["rows"].values():
        r["series"] = [10] * 26
    g = pulse._public(snap, [], None, None)
    assert g["coverage"]["status"] == "unknown"
    pre = g["bundles"][0][0]
    assert pre["first_in_4w"] is None
    assert pre["past"]["beat_weeks"] is None
    prior = pre["member_version"]
    snap["groups"][0]["keys"].reverse()
    assert (
        pulse._public(snap, [], None, None)["bundles"][0][0]["member_version"] == prior
    )
    for i in range(3):
        snap["rows"][str(i)]["width"][-1] = None
    snap["rows"]["10"] = deepcopy(snap["rows"]["0"])
    snap["groups"][0]["keys"].append("10")
    changed = pulse._public(snap, [], None, None)["bundles"][0][0]
    assert changed["member_version"] != prior
    assert changed["past"]["weeks_above"] is None


def test_prior_comparison_requires_the_same_pair_and_uses_only_weekly_information():
    old = _pulse_sample()
    before = deepcopy(old)
    for parent in old["groups"]:
        parent["leaders"] = ["0", "2", "4", "5"]
    now = _pulse_sample()
    for parent in now["groups"]:
        parent["leaders"] = ["0", "1"]
        parent["keys"] = [k for k in parent["keys"] if k != "5"] + ["10"]
    now["rows"]["10"] = deepcopy(now["rows"]["0"])
    now["rows"]["4"]["ma"] = None
    retained = deepcopy(now)
    out = pulse._public(now, [], None, old)["bundles"][0][0]
    assert out["prior"] == ["0", "2", "4", "5"]
    assert out["prior_unknown"] == ["4", "5"]
    # A mid-week gap for code 2 does not change the weekly comparison.
    anchor = {k: (10, 10, 25) for k in now["rows"]}
    quotes = {k: x for k, x in anchor.items() if k != "2"}
    second = pulse._public(now, [anchor, quotes], "2026-12-28", old, ["2026-12-28"])
    assert second["bundles"][0][0]["prior_unknown"] == ["4", "5"]
    assert now == retained
    before["groups"][0]["scope_id"] = "dc:changed"
    changed = pulse._public(now, [], None, before)["bundles"][0][0]
    assert changed["prior"] is None and changed["prior_unknown"] is None


def test_compact_origin_keeps_its_own_catalogue_and_shared_leaders():
    snap = _pulse_sample()
    names = {k: f"{int(k):06}.SZ" for k in snap["rows"]}
    snap["rows"] = {names[k]: r for k, r in snap["rows"].items()}
    snap["universe"] = list(snap["rows"])
    for g in snap["groups"]:
        for field in ("keys", "leaders"):
            g[field] = [names[k] for k in g[field]]
    snap["coverage"] = dict(
        status="partial",
        as_of=snap["day"],
        source_id="d" * 64,
        expected=20,
        covered=18,
        missing=2,
    )
    compact = scope.retained(snap, snap["day"], True)
    assert compact["coverage"] == snap["coverage"]
    assert set(compact["rows"]) == {names["0"], names["1"], names["2"]}
    current = deepcopy(snap)
    current["coverage"] = dict(
        snap["coverage"], status="complete", missing=0, covered=20
    )
    pulse_data = pulse._public(current, [], None, compact)
    assert pulse_data["coverage"]["status"] == "complete"
    assert pulse_data["bundles"][0][0]["prior"] == [names["0"], names["1"]]
    records = pulse.archive(
        None,
        {snap["day"]: {"scope": compact}},
        [{"day": snap["day"], "facts": {}, "cycles": {}}],
    )
    assert records[0]["coverage"] == snap["coverage"]
    assert records[0]["concept_day"] == snap["concept_day"]
    assert (
        records[0]["groups"][0]["member_version"]
        == pulse_data["bundles"][0][1]["member_version"]
    )
