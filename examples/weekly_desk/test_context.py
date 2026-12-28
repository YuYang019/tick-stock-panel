"""Read-only trend evidence cannot promote candidates or rewrite the baseline."""

from datetime import timedelta
from types import SimpleNamespace

import numpy as np
from fastapi import FastAPI
from fastapi.testclient import TestClient

from examples.weekly_desk.backend import extension, trend_context as tc
from examples.weekly_desk.test_swing import END, _fixture, _write

DAYS = [(END - timedelta(weeks=i)).isoformat() for i in reversed(range(37))]


def test_lead_excludes_current_week_and_needs_observable_history():
    close = np.ones(37)
    index = np.ones(37)
    index[-1] = 0.7
    assert tc.relative_lead(close, index, DAYS)["seen"] is False
    index[-5] = 0.9
    assert tc.relative_lead(close, index, DAYS) == dict(seen=True, day=DAYS[-5])
    close[-5] = 1.1
    assert tc.relative_lead(close, index, DAYS)["seen"] is False
    close[-5] = np.nan
    assert tc.relative_lead(close, index, DAYS)["seen"] is None


def test_break_must_follow_most_recent_signal_and_precede_today():
    close, line = np.ones((2, 37))
    close[-4] = 0.9
    assert not tc.reentry([10, 34], close, line, DAYS)["seen"]
    assert tc.reentry([10], close, line, DAYS)["first_observed_break"] == DAYS[-4]
    close[-4] = np.nan
    assert tc.reentry([10], close, line, DAYS)["seen"] is None
    close[-2] = 0.8
    assert tc.reentry([10], close, line, DAYS)["complete"] is False


def test_exclude_self_and_require_five_other_valid_peers():
    rows = [
        dict(
            symbol=str(i), l3_code="A" if i < 6 else "B", m10=5, close=6 if i < 4 else 4
        )
        for i in range(8)
    ]
    info = tc.breadth(rows)
    assert info["0"]["above_ma10"] == 3
    assert info["0"]["valid_peers"] == 5
    assert info["0"]["market_share"] == 3 / 7
    assert info["0"]["stronger"] is True
    assert info["6"]["stronger"] is None
    rows[5]["m10"] = None
    assert tc.breadth(rows)["0"]["stronger"] is None


def test_early_does_not_cross_previous_strong_week():
    states = ["side"] * 37
    states[-1] = states[-4] = "up"
    assert tc.early([25, 32], states, DAYS)["recorded"] is False
    assert tc.early([25, 34, 35], states, DAYS)["day"] == DAYS[34]
    states[-2] = "up"
    assert tc.early([34], states, DAYS)["recorded"] is None


def test_opt_in_swing_projection_preserves_digest_and_missing_market(
    tmp_path, monkeypatch
):
    app = FastAPI()
    monkeypatch.setattr(extension, "_context", SimpleNamespace(data_dir=tmp_path))
    extension.setup(app)
    _fixture(tmp_path)
    url = "/api/extensions/research.weekly-desk/swing?as_of=" + END.isoformat()
    with TestClient(app) as client:
        old = client.get(url).json()
        new = client.get(url + "&include_context=true").json()
        ctx = new.pop("context")
        assert old == new
        assert ctx["ready"] and ctx["watch_only"]
        assert ctx["trend_check"]["eligible"] is None
        assert ctx["selection_revision"] == old["revision"]
        (item,) = ctx["rows"].values()
        assert item["rs_lead"]["seen"] is None and item["early"]["on_turn"] is None
        assert item["industry"]["stronger"] is None
        _write(tmp_path, END + timedelta(weeks=1), 9999.0)
        assert client.get(url + "&include_context=true").json()["context"] == ctx
        assert client.get(url).json() == old


def test_older_index_repairs_invalidate_evidence_but_not_market_or_selection(tmp_path):
    import json

    from examples.weekly_desk.backend import market, swing
    from examples.weekly_desk.test_market import _write as write_index

    dates = _fixture(tmp_path)

    def quote(day):
        (path,) = market.index_paths(tmp_path, [[(day, None)]])
        write_index(path, (day, "000985.CSI", 100 + dates.index(day), 100))

    for d in dates[-36:]:
        quote(d)

    def read():
        return json.loads(swing.read(tmp_path, END, include_context=True))

    partial = read()
    for_market = partial.pop("context")
    assert partial["market"]["state"] == "up"
    assert for_market["trend_check"]["raw"] == 1
    assert for_market["trend_check"]["state"] == "up"
    (item,) = for_market["rows"].values()
    assert item["early"]["on_turn"] is None
    quote(dates[-37])
    complete = read()
    updated = complete.pop("context")
    assert partial == complete and for_market["revision"] != updated["revision"]
    (item,) = updated["rows"].values()
    assert item["early"]["on_turn"] is False


def test_public_comparison_freezes_stable_orders_and_rejects_mixed_versions(tmp_path):
    import json

    import pytest

    from examples.weekly_desk import archive
    from examples.weekly_desk.backend import changes

    candidates = [dict(symbol=s, trend_rank=i, adv20=7) for i, s in enumerate("ABC", 1)]
    board = dict(
        revision="old",
        day=DAYS[-1],
        source_id="same",
        market=dict(state="dry"),
        candidates=candidates,
    )
    snapshot = dict(
        day=DAYS[-1],
        swing=dict(source_id="same"),
        columns=["symbol", "r13", "vol", "danger", "twice", "account"],
        rows=[
            ["A", 0.1, None, False, False, "private"],
            ["B", 0.6, 1.5, True, False, "private"],
            ["C", 0.2, 2, False, False, "private"],
        ],
    )
    evidence = dict(
        ready=True,
        day=DAYS[-1],
        source_id="same",
        version=tc.VERSION,
        revision="evidence",
        selection_revision="old",
        rows={s: dict(reentry=dict(seen=s != "B")) for s in "ABC"},
    )
    trial = archive.comparison(snapshot, board, evidence)
    assert trial["baseline"] == list("ABC")
    assert trial["volume_first"] == list("BCA")
    assert trial["reentry_first"] == list("ACB")
    assert trial["watch_only"] and trial["state"] == "dry"
    assert "private" not in json.dumps(trial)
    folder = tmp_path / "research/weekly-context"
    first = changes.publish(folder, trial)
    assert first == changes.publish(folder, trial)
    with pytest.raises(OSError):
        changes.publish(folder, dict(trial, watch_only=False))
    with pytest.raises(ValueError):
        archive.comparison(snapshot, board, dict(evidence, selection_revision="wrong"))


def test_optional_context_failure_does_not_break_main_list(tmp_path, monkeypatch):
    import json

    from examples.weekly_desk.backend import swing

    _fixture(tmp_path)
    before = json.loads(swing.read(tmp_path, END))

    def unavailable(root, weeks, state):
        raise OSError("missing observations")

    monkeypatch.setattr(tc, "_benchmark", unavailable)
    after = json.loads(swing.read(tmp_path, END, include_context=True))
    failed = after.pop("context")
    assert not failed["ready"] and failed["rows"] == {}
    assert after == before
