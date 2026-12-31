"""End-to-end boundaries for the weekly review (local fixtures, no network)."""

from datetime import date, timedelta
from types import SimpleNamespace

from fastapi import HTTPException
import polars as pl
import pytest

from examples.weekly_desk.backend import extension, line_signals
from examples.weekly_desk.backend import guide_cohort as cohort
from examples.weekly_desk.backend import guide_reports as reports


A, B = "000001.SZ", "600000.SH"


def prepared(tmp_path, monkeypatch):
    origin = date(2025, 6, 27)
    days = [origin + timedelta(weeks=i) for i in range(-39, 19)]
    quotes = []
    for i, d in enumerate(days):
        p = tmp_path / (d.isoformat() + ".parquet")
        pl.DataFrame(
            dict(
                symbol=[A, B],
                date=[d, d],
                close=[float(i + 1), 100.0],
                volume=[3.0, 7.0],
            )
        ).write_parquet(p)
        quotes.append([(d, p)])
    revisions = {str(origin): "one"}
    v = SimpleNamespace(
        day=str(days[-1]),
        root=tmp_path,
        cut=days[-1],
        source="src",
        stamp="p0",
        version=lambda: "p0",
    )
    monkeypatch.setattr(
        extension,
        "calendar",
        lambda root, cut, count: [g for g in quotes if g[0][0] <= cut][-count:],
    )
    monkeypatch.setattr(extension, "check_dates", lambda *a, **kw: None)
    monkeypatch.setattr(line_signals, "revisions", lambda view, n: revisions)

    def history(view, n):
        assert view.cut == origin and view.day == str(origin)
        return [
            dict(
                day=str(origin),
                queue_ready=True,
                revision="one",
                industries=[
                    dict(name="样例", early=True, lasting=False, candidates=[B, A])
                ],
                facts={A: dict(name="甲"), B: dict(name="乙")},
            )
        ]

    monkeypatch.setattr(line_signals, "frames", history)
    return v, origin, quotes


def test_group_asof_selection_and_data_gap(tmp_path, monkeypatch):
    v, origin, rows = prepared(tmp_path, monkeypatch)
    first = cohort.read(v, origin, "样例")
    assert first["through"] == str(origin + timedelta(weeks=13))
    assert first["origin"] == str(origin) and first["origin_type"] == "rebuilt"
    assert [r["symbol"] for r in first["members"]] == [B, A]
    assert first["members"][1]["values"][0] == 100
    assert first["members"][1]["values"][-1] == pytest.approx(132.5)
    d, p = rows[41][0]
    pl.DataFrame(
        dict(
            symbol=[A, A, B], date=[d, d, d], close=[1.0, 2.0, 100.0], volume=[7, 7, 8]
        )
    ).write_parquet(p)
    changed = cohort.read(v, origin, "样例")
    assert changed["members"][1]["values"][2] is None
    assert changed["members"][0]["values"][2] == 100
    assert changed["members"][1]["values"][-1] == pytest.approx(132.5)
    v.day = str(origin + timedelta(weeks=3))
    v.cut = date.fromisoformat(v.day)
    short = cohort.read(v, origin, "样例")
    assert short["through"] == v.day and len(short["days"]) == 4
    assert short["members"][0]["values"] == first["members"][0]["values"][:4]
    with pytest.raises(HTTPException):
        cohort.read(v, v.cut + timedelta(weeks=1), None)
    with pytest.raises(HTTPException):
        cohort.read(v, origin, "别的组")


def test_group_rejects_stale_prices(tmp_path, monkeypatch):
    v, origin, _ = prepared(tmp_path, monkeypatch)
    real = cohort._prices

    def change(pairs, symbols):
        values = real(pairs, symbols)
        day, path = pairs[-1]
        pl.DataFrame(
            dict(symbol=[A], date=[day], close=[123.0], volume=[5.0])
        ).write_parquet(path)
        return values

    monkeypatch.setattr(cohort, "_prices", change)
    with pytest.raises(HTTPException) as err:
        cohort.read(v, origin, None)
    assert err.value.status_code == 409


def test_financials_skip_same_day_and_later_duplicates(tmp_path):
    v = SimpleNamespace(
        day="2025-08-29", source="one", root=tmp_path, stocks={A: {}, B: {}}
    )
    assert not reports.read(v, A)["ready"]
    f = tmp_path / "financials" / "income" / "part.parquet"
    f.parent.mkdir(parents=True)
    raw = pl.DataFrame(
        dict(
            symbol=[A] * 6,
            period_end=["2024-06-30"] + ["2025-06-30"] * 5,
            announce_date=[
                "2024-08-20",
                "2025-08-18",
                "2025-08-20",
                "2025-08-29",
                "2025-09-21",
                "2025-05-01",
            ],
            revenue=[100.0, 111.0, 120.0, 999.0, 888.0, 777.0],
            net_income_attributable=[-1.0, 1.0, 2.0, 3.0, 4.0, 5.0],
        )
    )
    raw.write_parquet(f)
    result = reports.read(v, A)
    assert result["ready"]
    assert not reports.read(v, B)["ready"]
    rev, profit = result["rows"]
    assert rev["published"] == "2025-08-20"
    assert rev["current"] == 120 and rev["yoy"] == pytest.approx(0.2)
    assert profit["current"] == 2 and profit["yoy"] is None
    assert rev["revised"]
    assert result["missing"]
    pl.concat(
        [raw, raw.slice(2, 1).with_columns(pl.lit(121.0).alias("revenue"))]
    ).write_parquet(f)
    conflict = reports.read(v, A)
    assert not conflict["ready"] and "冲突" in str(conflict["missing"])
    raw.drop("announce_date").write_parquet(f)
    assert not reports.read(v, A)["ready"]
    with pytest.raises(HTTPException):
        reports.read(v, "999999.SZ")


def test_guide_version_and_symbol_boundary(monkeypatch):
    from examples.weekly_desk.backend import guide

    v = SimpleNamespace(
        day="2025-06-27", source="same", stocks={A: {}}, reply=lambda **kw: kw
    )
    for query in [
        ("paths", "other", A),
        ("similar", "same", None),
        ("feedback", "same", A),
        ("reports", "same", B),
        ("rotation", "same", None, date(2024, 1, 1)),
    ]:
        with pytest.raises(HTTPException):
            guide.project(v, *query)
    src = dict(symbol=A, day=v.day, source_id=v.source)
    monkeypatch.setattr(reports, "read", lambda view, symbol: src)
    assert guide.project(v, "reports", "same", A) == dict(topic="reports", guide=src)
    for invalid in [
        dict(symbol=B),
        dict(day="2025-07-04"),
        dict(source_id="different"),
    ]:
        monkeypatch.setattr(reports, "read", lambda view, symbol: src | invalid)
        with pytest.raises(HTTPException) as err:
            guide.project(v, "reports", "same", A)
        assert err.value.status_code == 409


def test_halts_and_late_listing_cannot_set_an_entry_price(tmp_path):
    pairs = []
    for n in range(4):
        day = date(2025, 7, n + 1)
        path = tmp_path / f"{n}.parquet"
        pl.DataFrame(
            dict(
                symbol=[A, B],
                date=[day, day],
                close=[100.0 - n * 6, 90.0 + n],
                volume=[0 if n == 2 else 10, 10 if n > 0 else 0],
            )
        ).write_parquet(path)
        pairs.append((day, path))
    prices = cohort._prices(pairs, [A, B])
    assert prices[A] == pytest.approx([100.0, 94.0, None, 82.0])
    assert prices[B] == [None] * 4


def test_batch_respects_actual_shanghai_capture_day(tmp_path, monkeypatch):
    from examples.weekly_desk.backend import line_log

    v, origin, _ = prepared(tmp_path, monkeypatch)
    v.cut = origin
    v.day = str(origin)
    frame = line_signals.frames(v, 1)[-1]
    record = dict(
        groups=[dict(frame["industries"][0], candidates=[A])],
        facts={
            A: dict(
                name="甲",
                gain13=0.0,
                rank=1,
                above10=True,
                leader=True,
                over=False,
                spread=0.0,
            )
        },
        input_id="revised",
        source_id=v.source,
        version=line_log.VERSION,
        created_at="2025-06-30T16:01:00+00:00",
        revision=str(origin),
        day=str(origin),
    )
    path = line_log._folder(v.root) / (str(origin) + ".json")
    line_log.journal.publish(path, record)
    early = cohort.read(v, origin, "样例")
    assert [r["symbol"] for r in early["members"]] == [B, A]
    assert early["origin_type"] == "rebuilt" and early["captured"] is None
    v.cut = origin + timedelta(days=7)
    v.day = str(v.cut)
    later = cohort.read(v, origin, "样例")
    assert [r["symbol"] for r in later["members"]] == [A]
    assert later["origin_type"] == "revised" and later["captured"] == "2025-07-01"


@pytest.mark.parametrize(
    ("announcement", "period"),
    [("20250623", "20250331"), (20250623, 20250331), ("2025-06-23", "2025-03-31")],
)
def test_calendar_and_report_use_the_same_disclosure_dates(
    tmp_path, announcement, period
):
    from examples.weekly_desk.backend import research_task

    p = tmp_path / "financials/income/part.parquet"
    p.parent.mkdir(parents=True)
    pl.DataFrame(
        dict(
            symbol=[A],
            period_end=[period],
            announce_date=[announcement],
            revenue=[11.0],
        )
    ).write_parquet(p)
    v = SimpleNamespace(root=tmp_path, day="2025-06-27", source="m1", stocks={A: {}})
    assert research_task.calendar(v.root, "2025-06-23")["reports"] == {}
    actual = research_task.calendar(v.root, v.day)["reports"]
    assert actual == {A: "2025-06-23"}
    assert reports.read(v, A)["rows"][0]["published"] == actual[A]
