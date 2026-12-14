"""The day the group qualified matters even if no new stock qualifies today."""

from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
import json
from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient
import polars as pl
import pytest

from examples.weekly_desk.backend import changes, extension

END = date(2025, 6, 27)


def sample(offset, hits=0, route="reclaim"):
    day = END + timedelta(weeks=offset)
    rows = []
    for i in range(12):
        rows.append(
            dict(
                day=str(day),
                l3_name="甲",
                l3_code="A",
                name=f"甲{i}",
                symbol=f"{i:06}.SZ",
                close=12.0,
                m24=11.0,
                m10=11.0,
                r13=i / 100,
                rps=float(i),
                amount=i + 1.0,
                vol=2.0,
                suspended=False,
                repeated=False,
                trend=False,
                reclaim=False,
                twice=False,
                danger=False,
                new_low=None,
                new_high=i > 8,
            )
        )
        rows[-1][route] = i < hits
    return pl.DataFrame(rows)


def signals(route="reclaim"):
    return [sample(i) for i in range(-4, 0)] + [sample(0, 3, route)]


def test_fixed_cohort_tracks_drop_repair_holes_and_industry_change():
    frames = signals()
    original = changes.report(frames)
    assert len(original["events"]) == 1
    frame = sample(1).with_columns(
        pl.Series("close", [10.0, None, 13.0] + [12.0] * 9),
        pl.Series("l3_code", ["B"] + ["A"] * 11),
        pl.Series("reclaim", [False] * 3 + [True] * 4 + [False] * 5),
    )
    result = changes.report(frames + [frame])
    assert len(result["events"]) == 1
    e = result["events"][0]
    assert e["id"] == original["events"][0]["id"]
    assert len(e["stocks"]) == 3 and len(e["added"]) == 4
    assert all(s["rps_week"] == 0 for s in e["added"])
    assert (e["above"], e["ahead"], e["missing"], e["lost"]) == (1, 1, 1, 1)
    assert e["stocks"][0]["changed_industry"]
    assert e["stocks"][0]["failed"] == "2025-07-04"
    assert e["stocks"][1]["failed"] is None
    assert e["then"] == original["events"][0]["then"]
    recovered = changes.report(frames + [frame, sample(2)])["events"][0]
    assert recovered["stocks"][0]["repaired"] == "2025-07-11"
    assert recovered["above"] == 3 and recovered["ahead"] == 0


def test_rules_require_unbroken_cooldown_and_two_closes_on_trend():
    assert not changes.report(signals()[:-1] + [sample(0, 2)])["events"]
    assert not changes.report(
        signals()[:-1] + [sample(0, 3).with_columns(repeated=True)]
    )["events"]
    with pytest.raises(ValueError):
        changes.report(signals()[1:])
    frames = signals("trend")
    one = sample(1).with_columns(close=9.0)
    two = sample(2).with_columns(close=9.0, twice=True)
    assert changes.report(frames + [one])["events"][0]["lost"] == 0
    assert changes.report(frames + [one, two])["events"][0]["lost"] == 3
    report = changes.report(
        frames + [sample(i) for i in range(1, 5)] + [sample(5, 3, "trend")]
    )
    assert [e["age"] for e in report["events"]] == [0, 5]
    assert report["market"]["highs"] == 3 and report["market"]["lows"] is None
    assert report["events"][0]["now"]["share_without_leader"] == pytest.approx(66 / 78)


def test_immutable_versions_are_concurrent_and_content_addressed(tmp_path):
    report = changes.report(signals())
    with ThreadPoolExecutor(4) as pool:
        versions = list(pool.map(lambda _: changes.archive(tmp_path, report), range(8)))
    assert len(set(versions)) == 1
    assert json.loads(versions[0].read_bytes()) == report
    other = changes.report(signals()[:-1] + [sample(0, 4)])
    assert changes.archive(tmp_path, other) != versions[0]
    assert json.loads(versions[0].read_bytes()) == report


def test_endpoint_no_archive_and_no_future(tmp_path, monkeypatch):
    app = FastAPI()
    extension.setup(app)
    monkeypatch.setattr(extension, "_context", SimpleNamespace(data_dir=tmp_path))
    with TestClient(app) as client:
        url = "/api/extensions/research.weekly-desk/changes"
        assert client.get(url).status_code == 422
        assert client.get(url + "?as_of=xx").status_code == 422
        monkeypatch.setattr(changes, "read", lambda root, d: b'{"day":"2025-06-27"}')
        reply = client.get(url + "?as_of=2025-06-27")
        assert reply.json() == {"day": "2025-06-27"}
        assert reply.headers["cache-control"] == "no-store"


def test_roundoff_is_not_breadth_or_a_false_breakdown():
    frame = sample(1).with_columns(m10=12.0 - 1e-15, m24=12.0 + 1e-15)
    result = changes.report(signals() + [frame])
    assert result["market"]["above"] == 0
    assert result["events"][0]["now"]["above"] == 0
    assert result["events"][0]["lost"] == 0
    assert result["events"][0]["above"] == 0


def test_missing_index_is_not_replaced_by_earlier_quotes(tmp_path):
    ends = [END - timedelta(weeks=i) for i in range(19, -1, -1)]
    months = [date(2025, 4, 30), date(2025, 5, 30)]
    days = sorted(set(ends + months))

    def run(coverage):
        path = tmp_path / "ix.parquet"
        pl.DataFrame(
            {
                "date": coverage,
                "close": [100.0 if d != END else 120.0 for d in coverage],
                "symbol": ["000001.SH"] * len(coverage),
            }
        ).write_parquet(path)
        return changes._benchmark(ends, months, [path])

    assert run(days)["m20"] == 101
    assert run(days)["monthly"] == 0
    assert run(days[:-1])["m20"] is None
    assert run(days[:-1])["close"] is None
    assert run([d for d in days if d != months[-1]])["monthly"] is None


def test_manual_archive_rejects_read_only_and_stale_data(tmp_path, monkeypatch, capsys):
    from examples.weekly_desk import archive

    state = changes.report(signals())
    state["archived"] = True
    monkeypatch.setattr(changes, "read", lambda data, day: json.dumps(state).encode())
    archive.run(tmp_path, END)
    assert state["revision"] in capsys.readouterr().out
    with pytest.raises(ValueError, match="滞后"):
        archive.run(tmp_path, END + timedelta(weeks=2))
    state["archived"] = False
    with pytest.raises(ValueError, match="保存"):
        archive.run(tmp_path, END)
