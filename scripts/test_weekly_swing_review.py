import csv
import hashlib
import json
from datetime import date, timedelta

import polars as pl
import pytest

import weekly_swing_review as review


START = date(2024, 1, 5)


def day(w):
    return START + timedelta(weeks=w)


def seal(root, w=0, **updates):
    stamp = day(w).isoformat()
    board = dict(
        day=stamp,
        market=dict(state="down", day=stamp),
        version="swing-v1",
        candidates=[
            dict(symbol=s, trend_rank=i if i <= 4 else None, initial_close=150)
            for i, s in enumerate("ABCDE", 1)
        ],
        picks=["A", "B"],
        cap_picks=["D", "B", "C"],
        shortlist=["D"],
        reversal=["E"],
        title="周线发现",
    )
    board.update(updates)
    rev = hashlib.sha256(
        json.dumps(board, sort_keys=True, allow_nan=False).encode()
    ).hexdigest()
    path = root / "research/weekly-swing" / stamp / (rev + ".json")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(dict(board, revision=rev)), encoding="utf-8")
    return path


def prices(root):
    for w in range(28):
        path = root / "kline_daily_enriched" / f"date={day(w)}" / "part.parquet"
        path.parent.mkdir(parents=True)
        c = [100, 100, 100, 100, 100]
        if w == 1:
            c = [150, 80, 90, 180, 200]
        if w == 2:
            c = [80, 150, 110, 90, 200]
        if w == 27:
            c = [160] * 5
        pl.DataFrame(
            dict(
                date=[day(w)] * 5,
                symbol=list("ABCDE"),
                volume=[1, 1, 1, int(w != 1), 1],
                close=c,
            )
        ).write_parquet(path)


def test_same_prices_exact_order_no_forward_fill_and_pending(tmp_path):
    prices(tmp_path)
    base = seal(tmp_path)
    later = seal(tmp_path, 1)
    seal(tmp_path, 27).write_text("ignored future archive")
    out = tmp_path / "review"
    report = review.run(tmp_path, out, day(26))
    assert report["matured"] == 1
    assert report["pending"] == ["2024-01-12"]
    assert report["revisions"] == {
        "2024-01-05": base.stem,
        "2024-01-12": later.stem,
    }
    rows = {
        r["method"]: r
        for r in csv.DictReader((out / "weekly.csv").read_text().splitlines())
    }
    assert rows["picks"]["before"] == "1" and rows["picks"]["risk"] == "1"
    assert rows["cap_picks"]["before"] == "0"
    assert rows["trend"]["n"] == "4"
    assert rows["trend"]["missing"] == "1"
    assert rows["trend"]["end"] == "0"  # +27 is outside the horizon
    assert float(rows["random3"]["week_hit"]) == 0.75
    assert report["summary"]["picks"]["week_rate"] == 1
    assert report["summary"]["cap_picks"]["week_rate"] == 0
    assert report["summary"]["trend"]["stock_rate"] == 0.25


def test_early_touch_does_not_mature_and_empty_weeks_count(tmp_path):
    prices(tmp_path)
    seal(tmp_path)
    seal(tmp_path, 1, candidates=[], picks=[], cap_picks=[], shortlist=[], reversal=[])
    out = tmp_path / "review"
    pending = review.run(tmp_path, out, day(26) - timedelta(days=1))
    assert pending["matured"] == 0 and pending["summary"]["picks"]["week_rate"] is None
    report = review.run(tmp_path, out, day(27))
    assert report["matured"] == 2
    assert report["summary"]["picks"]["week_rate"] == 0.5
    assert report["summary"]["random3"]["week_rate"] == 0.375


def test_duplicate_date_needs_explicit_revision_and_cannot_tamper(tmp_path):
    prices(tmp_path)
    first = seal(tmp_path)
    seal(tmp_path, picks=[])
    out = tmp_path / "review"
    with pytest.raises(ValueError, match="--revision"):
        review.run(tmp_path, out, day(26))
    choice = [f"{START}={first.stem}"]
    assert (
        review.run(tmp_path, out, day(26), revisions=choice)["summary"]["picks"][
            "week_rate"
        ]
        == 1
    )
    board = json.loads(first.read_bytes())
    board["picks"] = []
    first.write_text(json.dumps(board))
    with pytest.raises(ValueError, match="SHA-256"):
        review.run(tmp_path, out, day(26), revisions=choice)


@pytest.mark.parametrize(
    "invalid",
    [
        dict(market=dict(day=day(1).isoformat(), state="up")),
        dict(picks=["E"]),
        dict(version="swing-v2"),
        dict(picks=["A", "A"]),
        dict(ready=False),
    ],
)
def test_bad_inputs_rejected_even_with_valid_hash(tmp_path, invalid):
    seal(tmp_path, **invalid)
    with pytest.raises(ValueError, match="2024-01-05"):
        review.run(tmp_path, tmp_path / "out", day(26))


def test_last_eligible_close_counts_but_next_week_cannot_change_outcome(tmp_path):
    prices(tmp_path)
    seal(tmp_path)
    path = tmp_path / "kline_daily_enriched" / f"date={day(26)}" / "part.parquet"
    pl.read_parquet(path).with_columns(
        close=pl.Series([100, 100, 150, 80, 90])
    ).write_parquet(path)
    report = review.run(tmp_path, tmp_path / "out", day(27))
    assert report["unarchived_matured"] == [day(1).isoformat()]
    assert report["summary"]["trend"]["before"] == 2
    assert report["summary"]["trend"]["risk"] == 2
    assert report["summary"]["trend"]["end"] == 1
    assert report["summary"]["random3"]["week_rate"] == 1  # 3 of 4 with 2 winners
    assert report["summary"]["random3"]["before"] == 1.5


def test_missing_signal_close_fails_instead_of_using_an_archived_price(tmp_path):
    prices(tmp_path)
    seal(tmp_path)
    path = tmp_path / "kline_daily_enriched" / f"date={day(0)}" / "part.parquet"
    pl.read_parquet(path).filter(pl.col("symbol") != "A").write_parquet(path)
    with pytest.raises(ValueError, match="缺少信号周收"):
        review.run(tmp_path, tmp_path / "out", day(26))


def test_p0_confirms_short_week_and_detects_incomplete_sessions(tmp_path):
    prices(tmp_path)
    seal(tmp_path)
    sessions = [day(w) for w in range(27)]
    sessions[1] -= timedelta(days=1)
    path = tmp_path / "kline_daily_enriched" / f"date={day(1)}"
    new = path.with_name(f"date={sessions[1]}")
    path.rename(new)
    bars = new / "part.parquet"
    pl.read_parquet(bars).with_columns(date=pl.lit(sessions[1])).write_parquet(bars)
    home = tmp_path / "research/p0"
    (home / "objects").mkdir(parents=True)
    doc = dict(
        end=day(26).strftime("%Y%m%d"),
        files=dict.fromkeys(
            ["index_member_all/Y", "index_member_all/N", "features/202407"],
            dict(sha256="a" * 64),
        ),
    )
    (home / "current.json").write_text(json.dumps(doc))
    part = home / "objects" / ("a" * 64 + ".parquet")
    dates = [d.strftime("%Y%m%d") for d in sessions]
    pl.DataFrame(dict(trade_date=dates)).write_parquet(part)
    report = review.run(tmp_path, tmp_path / "out", day(26))
    assert report["calendar"] == "P0" and report["summary"]["picks"]["before"] == 1
    pl.DataFrame(dict(trade_date=dates + [day(1).strftime("%Y%m%d")])).write_parquet(
        part
    )
    with pytest.raises(review.HTTPException, match="交易日"):
        review.run(tmp_path, tmp_path / "out", day(26))
