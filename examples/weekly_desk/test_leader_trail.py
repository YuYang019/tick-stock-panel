"""Weekly leaders stay with their original cohort, including after delisting."""

from datetime import date, datetime, timedelta
import json

import polars as pl
import pytest

from examples.weekly_desk.backend import leader_trail as trail, line_log
from examples.weekly_desk.test_line_log import A, B, view, frame, stub

DAYS = [(date(2025, 1, 3) + timedelta(weeks=i)).isoformat() for i in range(48)]


def batch(day, price=100):
    return {"day": day, "values": {A: {"price": price}}, "rebuilt": False}


def marks(prices, days):
    table = {}
    for i, (day, q) in enumerate(zip(days, prices, strict=True)):
        prior = prices[i - 1] if i else None
        row = [q, q / prior if q and prior else None, q / 50 - 1] if q else None
        table[day] = {"previous": days[i - 1] if i else None, "rows": {A: row}}
    return table


def test_multiple_breaks_remember_prior_price_and_first_recovery():
    # A shortened week still counts as one completed trading week.
    dates = ["2025-04-03", "2025-04-11", "2025-04-18", "2025-04-25", "2025-04-30"]
    history = marks([100, 80, 100, 88, 115], dates)
    origin = batch(dates[0])
    other = batch(dates[1], 80)
    trail.attach([origin, other], history, {}, dates[-1])
    v = origin["values"][A]["tracking"]
    assert v["peak_day"] == dates[-1] and v["level"] == pytest.approx(115)
    assert v["weeks"] == 0 and v["drawdown"] == 0
    assert v["rise13"] == pytest.approx(1.30)
    first, second = v["episodes"]
    assert first["recovered"] == dates[2] and second["recovered"] == dates[4]
    assert first["peak_day"] == dates[0] and first["low_day"] == dates[1]
    assert first["loss"] == pytest.approx(0.2)
    assert second["peak_day"] == dates[2] and second["loss"] == pytest.approx(0.12)
    assert len(other["values"][A]["tracking"]["episodes"]) == 1
    earlier = batch(dates[0])
    trail.attach([earlier], history, {}, dates[1])
    t = earlier["values"][A]["tracking"]
    assert t["peak_day"] == dates[0] and t["episodes"][0]["recovered"] is None
    assert t["drawdown"] == pytest.approx(0.2)
    assert t["weeks"] == 1 and t["last_day"] == dates[1]
    assert t["rise13"] == 1 and not t["reconstructed"]


def test_missing_quote_never_creates_a_recovery_or_new_peak():
    history = marks([100, 85, None, 112, 107], DAYS[:5])
    a = batch(DAYS[0])
    trail.attach([a], history, {}, DAYS[4])
    t = a["values"][A]["tracking"]
    assert t["gap"] == DAYS[2] and t["last_day"] == DAYS[1]
    assert t["episodes"][0]["recovered"] is None
    assert t["peak_day"] == DAYS[0]
    old = batch(DAYS[0])
    trail.attach(
        [old], {DAYS[0]: history[DAYS[0]], DAYS[4]: history[DAYS[4]]}, {}, DAYS[4]
    )
    assert old["values"][A]["tracking"]["last_day"] == DAYS[0]
    assert old["values"][A]["tracking"]["gap"]


def test_rebuilt_step_and_changed_source_do_not_rewrite_recorded_marks():
    history = marks([100, 80, 99], DAYS[:3])
    fresh = marks([100, 105, 99], DAYS[:3])
    a = batch(DAYS[0])
    archived = json.dumps(history)
    trail.attach([a], history, fresh, DAYS[2])
    t = a["values"][A]["tracking"]
    assert t["peak_day"] == DAYS[0] and t["drawdown"] == pytest.approx(0.01)
    assert t["revised"] and not t["reconstructed"]
    assert json.dumps(history) == archived
    a = batch(DAYS[0])
    trail.attach([a], {}, fresh, DAYS[2])
    t = a["values"][A]["tracking"]
    assert t["reconstructed"] and t["peak_day"] == DAYS[1]
    assert t["drawdown"] == pytest.approx(1 - 99 / 105)


def test_dated_raw_price_is_not_combined_with_another_adjustment_base():
    # Raw closes halve, while comparable closes lose only ten percent.
    hist = marks([100, 90, 80], DAYS[:3])
    for d in DAYS[1:3]:
        hist[d]["rows"][A][0] *= 0.5
    a = batch(DAYS[0])
    trail.attach([a], hist, {}, DAYS[2])
    t = a["values"][A]["tracking"]
    assert t["weeks"] == 2 and t["drawdown"] == pytest.approx(0.20)
    assert t["level"] == pytest.approx(50)
    assert t["peak_price"] == 100 and a["values"][A]["price"] == 100
    assert t["episodes"][0]["peak_price"] == 100
    assert t["episodes"][0]["low_day"] == DAYS[2]


def test_unknown_warmup_and_bad_archival_fields_do_not_trigger_events():
    hist = marks([100, 90], DAYS[:2])
    hist[DAYS[0]]["rows"][A][2] = None
    a = batch(DAYS[0])
    trail.attach([a], hist, {}, DAYS[1])
    assert a["values"][A]["tracking"]["rise13"] is None
    for wrong in [None, True, {"rows": 1}, {"rows": {A: [90, -1, 0.9]}}]:
        a = batch(DAYS[0])
        trail.attach([a], {**hist, DAYS[1]: wrong}, {}, DAYS[1])
        assert a["values"][A]["tracking"]["gap"] == DAYS[1]
        assert a["values"][A]["tracking"]["episodes"] == []
    rebuilt = dict(batch(DAYS[0]), rebuilt=True)
    trail.attach([rebuilt], hist, {}, DAYS[1])
    assert "tracking" not in rebuilt["values"][A]


def _view(root, day):
    test = view(root, day)
    test.cut = date.fromisoformat(day)
    return test


def _scope(i, leaders):
    from examples.weekly_desk.test_line_scope import sample

    seed = sample()
    codes = [A, B] + [f"60000{k}.SH" for k in range(8)]
    seed.update(
        day=DAYS[i], weeks=DAYS[i - 4 : i + 1], universe=codes, concept_day=None
    )
    seed["rows"] = dict(zip(codes, seed["rows"].values(), strict=True))
    seed["groups"][0].update(kind="三级行业", keys=codes, leaders=leaders)
    return seed


def _quote_file(root, day, a, b=10.0):
    p = root / "kline_daily_enriched" / ("date=" + day) / "part.parquet"
    p.parent.mkdir(exist_ok=True, parents=True)
    pl.DataFrame(
        dict(
            date=[date.fromisoformat(day)] * 2,
            symbol=[A, B],
            volume=[1, 1],
            close=[a, b],
            raw_close=[a, b],
        )
    ).write_parquet(p)
    return p


def test_background_capture_keeps_original_when_current_scope_missing(
    tmp_path, monkeypatch
):
    dates = DAYS[:43]
    history = []
    for i, day in enumerate(dates):
        q = [10.0, 8.0, 11.0][i - 40] if i >= 40 else 5.0
        _quote_file(tmp_path, day, q)
        f = frame(day, [A] if i == 40 else [B])
        f["facts"][A]["close"] = q
        f["facts"][B]["close"] = 10.0
        history.append(f)
    stub(monkeypatch, history)

    def scope(v, _):
        i = dates.index(v.day)
        return None if i == 42 else _scope(i, [A] if i == 40 else [B])

    monkeypatch.setattr(line_log.line_scope, "freeze", scope)

    def seal(d):
        return line_log.capture(
            _view(tmp_path, d), datetime.fromisoformat(d + "T18:00:00+08:00")
        )

    for d in dates[40:]:
        assert seal(d)
    originals = {p: p.read_bytes() for p in tmp_path.rglob("*.json")}
    assert len(originals) == 3
    line_log._saved.cache_clear()
    now = _view(tmp_path, dates[-1])
    p = line_log.read(now)["pulse"]
    assert not p["bundles"] and p["error"]
    last, first = p["archive"]
    assert last["groups"][0]["leaders"] == [B]
    assert first["groups"][0]["leaders"] == [A]
    t = first["values"][A]["tracking"]
    assert not t["reconstructed"] and not t["revised"]
    assert t["episodes"][0]["loss"] == pytest.approx(0.2)
    assert t["episodes"][0]["recovered"] == dates[-1]
    assert t["peak_day"] == dates[-1] and t["rise13"] == pytest.approx(1.2)
    assert seal(dates[-1])
    history[41]["revision"] = "corrected"
    _quote_file(tmp_path, dates[41], 13.0)
    p = line_log.read(now)["pulse"]
    after = p["archive"][-1]["values"][A]["tracking"]
    assert after["revised"] and after["episodes"] == t["episodes"]
    assert all(a.read_bytes() == b for a, b in originals.items())


def test_bounded_rebuild_and_broken_partition_keep_prior_record(tmp_path, monkeypatch):
    for i, d in enumerate(DAYS):
        _quote_file(tmp_path, d, float(10 + i))
    first = batch(DAYS[38], 48.0)
    older = batch(DAYS[0], 10.0)
    v = _view(tmp_path, DAYS[-1])
    frames = [frame(v.day, [B])]
    frames[0]["facts"][A]["close"] = 57.0
    original = trail.review.close_panel
    sizes = []

    def read(weeks, symbols):
        sizes.append(len(weeks))
        return original(weeks, symbols)

    monkeypatch.setattr(trail.review, "close_panel", read)
    trail.project(v, frames, {}, [first, older])
    assert sizes == [40]
    assert first["values"][A]["tracking"]["reconstructed"]
    assert older["values"][A]["tracking"]["gap"]
    (_quote_file(tmp_path, DAYS[-1], 25.0)).write_bytes(b"not a parquet file")
    trail.project(v, frames, {}, [first])
    assert first["values"][A]["tracking"]["gap"]
    assert first["values"][A]["price"] == 48.0


def test_contiguous_recorded_steps_outlive_short_rebuild_window():
    prices = [100.0, 115.0, 70.0] + [80.0] * 40 + [115.0, 110.0, 116.0, 105.0, 102.0]
    marks_all = marks(prices, DAYS)
    a = batch(DAYS[0])
    fresh = {k: v for k, v in marks_all.items() if k >= DAYS[-27]}
    trail.attach([a], marks_all, fresh, DAYS[-1])
    info = a["values"][A]["tracking"]
    assert info["last_day"] == DAYS[-1] and not info["gap"]
    assert info["episodes"][0]["peak_day"] == DAYS[1]
    assert info["episodes"][0]["recovered"] == DAYS[43]
    assert info["episodes"][1]["recovered"] == DAYS[45]
    assert info["drawdown"] == pytest.approx(1 - 102 / 116)
    assert info["weeks"] == 2
    del marks_all[DAYS[3]]
    trail.attach([a], marks_all, fresh, DAYS[-1])
    t = a["values"][A]["tracking"]
    assert t["gap"] and t["last_day"] == DAYS[2]
    assert t["episodes"][0]["recovered"] is None


def test_read_legacy_scope_without_weekly_steps_or_concept_fields(
    tmp_path, monkeypatch
):
    # A 5.38 file contains its public origin, but no later price marks.
    d = DAYS[39]
    frames = []
    for i, day in enumerate(DAYS[:43]):
        quote = 8.0 if i == 40 else 10.0
        _quote_file(tmp_path, day, quote)
        f = frame(day, [B])
        f["facts"][A]["close"] = quote
        frames.append(f)
    stub(monkeypatch, frames)
    record = dict(
        **line_log._origin(frames[39]),
        scope=_scope(39, [A]),
        version=line_log.VERSION,
        revision=d,
        source_id="old",
        created_at=d + "T18:00:00+08:00",
    )
    path = line_log._folder(tmp_path) / (d + ".json")
    line_log.journal.publish(path, record)
    previous = path.read_bytes()
    now = _view(tmp_path, DAYS[42])
    payload = line_log.read(now)["pulse"]
    (batch,) = payload["archive"]
    t = batch["values"][A]["tracking"]
    assert payload["error"] and t["reconstructed"] and not batch["rebuilt"]
    assert t["episodes"][0]["loss"] == pytest.approx(0.20)
    assert t["episodes"][0]["recovered"] == DAYS[41]
    assert path.read_bytes() == previous
    assert len(line_log._catalog(now)) == 1


@pytest.mark.parametrize("latest", [[100, 70, 95], [100, 110, 105]])
def test_changed_baseline_never_splices_different_vintages(latest):
    a = batch(DAYS[0])
    sealed = marks([100, 80], DAYS[:2])
    fresh = marks(latest, DAYS[:3])
    trail.attach([a], sealed, fresh, DAYS[2])
    t = a["values"][A]["tracking"]
    assert t["last_day"] == DAYS[1] and t["gap"] == DAYS[2] and t["revised"]
    assert t["episodes"][0]["recovered"] is None
    assert t["drawdown"] == pytest.approx(0.2)
    # Subsequent Friday may have been captured with that same changed baseline.
    fresh[DAYS[2]]["rows"][A].append(latest[1])
    sealed[DAYS[2]] = fresh[DAYS[2]]
    trail.attach([a], sealed, {}, DAYS[2])
    assert a["values"][A]["tracking"]["gap"] == DAYS[2]


def test_suspension_in_sealed_marks_cannot_be_filled_by_a_revised_quote():
    a = batch(DAYS[0])
    sealed = marks([100, 80, None], DAYS[:3])
    fresh = marks([100, 80, 102], DAYS[:3])
    trail.attach([a], sealed, fresh, DAYS[2])
    t = a["values"][A]["tracking"]
    assert t["last_day"] == DAYS[1] and t["gap"] == DAYS[2] and t["revised"]
    assert t["episodes"][0]["recovered"] is None
    assert t["drawdown"] == pytest.approx(0.2)


def test_crossing_a_split_requires_comparable_raw_basis():
    a = batch(DAYS[0])
    sealed = marks([100, 80], DAYS[:2])
    fresh = marks([50.0, 40.0, 51.0], DAYS[:3])
    # Forward-adjustment changes, but the quoted prices at the overlap are intact.
    for day, raw in zip(DAYS[:2], [100, 80], strict=True):
        fresh[day]["rows"][A][0] = raw
    trail.attach([a], sealed, fresh, DAYS[2])
    t = a["values"][A]["tracking"]
    assert not t["gap"] and t["episodes"][0]["recovered"] == DAYS[2]
    fresh[DAYS[1]]["rows"][A][0] = None
    trail.attach([a], sealed, fresh, DAYS[2])
    t = a["values"][A]["tracking"]
    assert t["gap"] == DAYS[2] and t["last_day"] == DAYS[1]
    assert t["episodes"][0]["recovered"] is None


def test_new_step_persists_raw_bridge_even_when_only_one_frame_is_supplied(tmp_path):
    # Friday's collector reads the previous raw endpoint from the same files
    # as the new adjusted return. Persist it even after the stock leaves.
    for i, d in enumerate(DAYS[:43]):
        _quote_file(tmp_path, d, [100.0, 80.0, 95.0][i - 40] if i >= 40 else 50.0)
    scopes = [_scope(40, [A])]
    sealed = {}
    for i in (40, 41, 42):
        if i == 42:
            _quote_file(tmp_path, DAYS[41], 70.0)
        d = DAYS[i]
        f = frame(d, [B])
        del f["facts"][A]
        sealed[d] = trail.capture(_view(tmp_path, d), f, scopes)
    assert sealed[DAYS[42]]["rows"][A][3] == 70.0
    assert sealed[DAYS[41]]["rows"][A][0] == 80.0
    a = batch(DAYS[40])
    trail.attach([a], sealed, {}, DAYS[42])
    t = a["values"][A]["tracking"]
    assert t["revised"] and t["gap"] == DAYS[42]
    assert t["last_day"] == DAYS[41] and t["drawdown"] == pytest.approx(0.2)
    assert t["episodes"][0]["recovered"] is None
