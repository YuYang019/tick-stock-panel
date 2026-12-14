"""Weekly tracking must match each point-in-time discovery cross section."""

import hashlib
import io
import json
from datetime import date, timedelta

import polars as pl
import pytest
from fastapi import HTTPException
from polars.testing import assert_frame_equal

from examples.weekly_desk.backend import extension, history

CUT = date(2025, 6, 27)
LAST = CUT - timedelta(days=1)
PREV = CUT - timedelta(weeks=1)


@pytest.fixture
def market(tmp_path):
    # Six usable observations, a shortened final week, and one future partition.
    days = [CUT - timedelta(weeks=n) for n in range(53, 0, -1)]
    days.extend([LAST - timedelta(days=1), LAST, CUT + timedelta(weeks=1)])
    for i, day in enumerate(days):
        folder = tmp_path / "kline_daily_enriched" / f"date={day}"
        folder.mkdir(parents=True)
        prices = [10.0 + i, 100.0 - i, 50.0, 50.0, 40.0 + i, 5.0 + i * 5]
        df = pl.DataFrame(
            dict(
                date=[day] * 6,
                symbol=list("ABCDEF"),
                close=prices,
                high=prices,
                raw_close=prices,
                volume=[2.0] * 6,
                amount=[100.0] * 6,
            )
        )
        if day == LAST:
            df = df.filter(pl.col("symbol") != "D")
        if i == 30:
            df = df.filter(pl.col("symbol") != "E")
        df.write_parquet(folder / "part.parquet")
    home = tmp_path / "research/p0"
    (home / "objects").mkdir(parents=True)
    doc = {"end": "20250704", "files": {}}

    def put(key, df):
        buf = io.BytesIO()
        df.write_parquet(buf)
        digest = hashlib.sha256(buf.getvalue()).hexdigest()
        (home / "objects" / (digest + ".parquet")).write_bytes(buf.getvalue())
        doc["files"][key] = {"sha256": digest}

    info = pl.DataFrame(
        [
            (
                d.strftime("%Y%m%d"),
                s,
                s != "C" or d >= LAST,
                s == "F" and d >= LAST,
                s == "D" and d == LAST,
            )
            for d in days
            for s in "ABCDEF"
        ],
        schema=["trade_date", "ts_code", "listed", "is_st", "is_suspended"],
        orient="row",
    )
    for month in {d[:6] for d in info["trade_date"]}:
        part = info.filter(pl.col("trade_date").str.starts_with(month))
        if month != "202506":
            part = part.drop("is_suspended")
        put("features/" + month, part)
    hist = pl.DataFrame(
        dict(
            ts_code=["A", "A", "B"],
            in_date=["20200101", "20250621", "20200101"],
            out_date=["20250620", None, "20250620"],
            name=["甲", "甲", "乙"],
            l1_name=["旧", "新", "旧"],
            l2_name=["旧", "新", "旧"],
            l3_name=["旧", "新", "旧"],
            l3_code=["1", "2", "1"],
        )
    )
    put("index_member_all/Y", hist.filter(pl.col("out_date").is_null()))
    put("index_member_all/N", hist.filter(pl.col("out_date").is_not_null()))
    (home / "current.json").write_text(json.dumps(doc))
    return tmp_path


def test_history_matches_discovery_without_future_pool_or_prices(market):
    frames = history.frames(market, CUT)
    assert len(frames) == 6
    assert all(f["day"].n_unique() == 1 for f in frames)
    assert [f["day"][0] for f in frames] == [
        (CUT - timedelta(weeks=n)).isoformat() for n in range(5, 0, -1)
    ] + [LAST.isoformat()]
    prev, last = frames[-2:]
    assert prev["symbol"].to_list() == list("ABDEF")
    assert last["symbol"].to_list() == list("ABCDE")
    assert prev["l3_code"][:2].to_list() == ["1", "1"]
    assert last["l3_code"][:2].to_list() == ["2", None]
    assert_frame_equal(prev, history.frames(market, PREV)[-1])
    for frame, cut in ((prev, PREV), (last, CUT)):
        original = json.loads(extension.snapshot(market, cut))
        assert frame.select(original["columns"]).rows() == [
            tuple(r) for r in original["rows"]
        ]


def test_extremes_amount_and_unknown_status(market):
    frames = history.frames(market, CUT)
    assert frames[0]["suspended"].null_count() == frames[0].height
    last = frames[-1]
    assert last["new_high"].to_list() == [True, False, False, None, None]
    assert last["new_low"].to_list() == [False, True, False, None, None]
    assert last["suspended"].to_list() == [False, False, False, True, False]
    assert last["amount"].to_list() == [200, 200, 200, 100, 200]
    assert last["close"][3] is None
    assert last["m24"][0] == pytest.approx((sum(range(40, 63)) + 64) / 24)


def test_requires_warmup_and_complete_p0(market):
    with pytest.raises(HTTPException) as exc:
        history.frames(market, CUT - timedelta(weeks=2))
    assert exc.value.status_code == 422
    with pytest.raises(HTTPException):
        history.frames(market, CUT, count=4)
    assert len(history.frames(market, CUT, count=5)) == 5
    manifest = market / "research/p0/current.json"
    doc = json.loads(manifest.read_bytes())
    del doc["files"]["features/202505"]
    manifest.write_text(json.dumps(doc))
    with pytest.raises(HTTPException, match="P0"):
        history.frames(market, CUT)


def test_incomplete_turnover_is_unknown_not_a_partial_total(market):
    prior = LAST - timedelta(days=1)
    path = market / "kline_daily_enriched" / f"date={prior}" / "part.parquet"
    pl.read_parquet(path).drop("amount").write_parquet(path)
    previous, last = history.frames(market, CUT)[-2:]
    assert previous["amount"][0] == 100
    assert last["amount"].null_count() == last.height
    assert last["close"][0] == 64


def test_legacy_industry_without_code():
    pool = pl.DataFrame(
        dict(ts_code=["A"], listed=[True], is_st=[False], trade_date=["20250620"])
    )
    hist = pl.DataFrame(
        dict(
            ts_code=["A"],
            in_date=["20250101"],
            out_date=["20250620"],
            name=["甲"],
            l1_name=["旧"],
            l2_name=["旧"],
            l3_name=["旧"],
        )
    )
    assert extension.dated_membership(pool, hist, "20250620")["l3_code"][0] is None


def test_changes_rebuild_is_causal_idempotent_and_revisable(market, monkeypatch):
    from examples.weekly_desk.backend import changes

    # The shortened week's Thursday is known only after Friday confirmation.
    original = changes.read(market, CUT)
    result = json.loads(original)
    assert result["day"] == LAST.isoformat()
    assert result["available_at"] == "2025-06-27T16:00:00+08:00"
    assert result["events"] == [] and result["index"] is None
    assert result["archived"]
    archive = market / "research/weekly-desk" / result["day"]
    assert len(list(archive.glob("*.json"))) == 1

    def revise(day):
        path = market / "kline_daily_enriched" / f"date={day}" / "part.parquet"
        pl.read_parquet(path).with_columns(close=pl.col("close") * 100).write_parquet(
            path
        )

    revise(CUT + timedelta(weeks=1))
    extension._cache.clear()
    assert original == changes.read(market, CUT)
    assert len(list(archive.glob("*.json"))) == 1
    revise(LAST)
    assert original != changes.read(market, CUT)
    assert len(list(archive.glob("*.json"))) == 2
    assert (
        json.loads((archive / (result["revision"] + ".json")).read_text())["market"]
        == result["market"]
    )

    def no_storage(*args):
        raise PermissionError("read-only")

    monkeypatch.setattr(changes, "archive", no_storage)
    extension._cache.clear()
    assert not json.loads(changes.read(market, CUT))["archived"]
    assert len(list(archive.glob("*.json"))) == 2


def test_changes_rejects_mid_scan_update(market, monkeypatch):
    from examples.weekly_desk.backend import changes

    original = history.frames

    def updated(*args, **kwargs):
        result = original(*args, **kwargs)
        with (market / "research/p0/current.json").open("a") as f:
            f.write(" ")
        return result

    monkeypatch.setattr(history, "frames", updated)
    with pytest.raises(HTTPException) as error:
        changes.read(market, CUT)
    assert error.value.status_code == 409
    assert not (market / "research/weekly-desk").exists()


def test_optional_evidence_preserves_legacy_table_and_handles_partial_high(
    market, monkeypatch
):
    # Holiday week, low missing throughout, missing high on one of its two days.
    prior = LAST - timedelta(days=1)
    path = market / "kline_daily_enriched" / f"date={prior}" / "part.parquet"
    pl.read_parquet(path).drop("high").write_parquet(path)
    monkeypatch.setenv("WEEKLY_DESK_PHASE", "0")
    old = json.loads(extension.snapshot(market, CUT))
    assert "phase_v1" not in old
    assert "phase_v1" not in history.frames(market, CUT)[-1].columns
    monkeypatch.setenv("WEEKLY_DESK_PHASE", "1")
    current = json.loads(extension.snapshot(market, CUT))
    table = current.pop("phase_v1")
    assert current == old
    rows = [dict(zip(table["columns"], r, strict=True)) for r in table["rows"]]
    assert [r["symbol"] for r in rows] == list("ABCDE")
    assert rows[0]["day"] == LAST.isoformat()
    assert rows[0]["week_high"] is rows[0]["week_low"] is None
    assert rows[0]["h4_state"] is None and rows[0]["c4"] == 62
    assert rows[3]["close"] is None
    latest = history.frames(market, CUT)[-1]
    assert latest["phase_v1"][0] == {k: v for k, v in rows[0].items() if k != "symbol"}


def test_cycle_freezes_deduped_members_and_counts_only_complete_paths():
    from examples.weekly_desk.backend.changes import _cycle_cohort

    def phase(high):
        return dict(sigma13=0.2, ranks={"reclaim": {"high_vol": high}})

    frame = pl.DataFrame(
        dict(
            day=["2026-09-11"] * 5,
            symbol=list("ABCDE"),
            close=[10.0] * 5,
            reclaim=[True] * 4 + [False],
            repeated=[False] * 3 + [True, False],
            phase_v1=[phase(True), phase(False), None, phase(True), None],
        )
    )
    future = [dict(A=8.0, B=10.0)] * 12 + [dict(A=12.0, C=7.0)]
    original = _cycle_cohort(frame, future[:-1])
    assert [r["symbol"] for r in original["items"]] == list("ABC")
    assert "all" not in original and "ret13" not in original["items"][0]
    result = _cycle_cohort(frame, future)
    assert result["all"]["valid"] == 2 and result["all"]["paths"] == 1
    assert result["high"]["winners"] == result["high"]["downs"] == 1
    assert result["kept"]["n"] == 2 and result["unknown"] == 1
    assert result["kept"]["paths"] == 0 and result["kept"]["median"] == pytest.approx(
        -0.3
    )
