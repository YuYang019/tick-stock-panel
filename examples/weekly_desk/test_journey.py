import numpy as np
from examples.weekly_desk.backend.journey import trace, traits


def frames(prices):
    return trace(
        [str(20200000 + i) for i in range(len(prices))], np.array(prices, float)
    )


def test_milestones_never_move_to_an_earlier_session():
    prices = [100] * 120 + [130, 150, 135, 149, 151, 200, 220, 176, 218, 220]
    full = frames(prices)
    for i in range(120, len(prices)):
        assert frames(prices[: i + 1])[-1] == full[i]
    assert [e["index"] for e in full[-1]["events"]] == [120, 122, 124, 125, 127, 129]
    assert full[127]["level"] == 220
    assert full[129]["elapsed"] == 2
    assert full[128]["state"] == "修复中"


def test_gap_unknown_and_no_reanchoring_inside_240_sessions():
    prices = [100] * 120 + [130, 100, 130] + [100] * 237 + [140]
    assert frames(prices)[122]["events"][0]["index"] == 120
    assert frames(prices)[-1]["events"][0]["index"] == 360
    prices[110] = np.nan
    assert not frames(prices)[120]["events"]
    assert traits(np.ones(21))["repair"] is None
    assert traits(np.array([100] * 19 + [90, 100]))["repair"] is None
    assert traits(np.array([100, 90] + [100] * 19))["repair"] == 1
    assert traits(np.array([100, 90] + [100] * 19))["draw"] == 0.1


def test_old_leader_uses_its_own_industry_and_cutoff():
    import polars as pl

    from examples.weekly_desk.backend.journey import peers

    def frame(order):
        return pl.DataFrame(
            dict(
                symbol=list(order),
                name=list(order),
                l3_code=["2", "1", "1"],
                l3_name=["另一个行业", "设备", "设备"],
                gain=[0.5, 0.4, 0.1],
            )
        )

    data = [(str(i), frame(order)) for i, order in enumerate(["CAB"] * 4 + ["CBA"])]
    result = peers(data, "A")
    assert result["4"]["old"] == "A"
    assert result["4"]["rank"] == 2
    assert result["4"]["leaders"][0]["symbol"] == "B"
    assert result["0"]["old"] is None
    assert peers(data[:3], "A")["2"] == result["2"]


def test_a_missing_close_is_not_a_repair_or_zero_drawdown():
    rows = frames([100] * 120 + [130, 150, 133, np.nan, 151])
    assert rows[-2]["close"] is None
    assert rows[-2]["now"] is None
    assert rows[-1]["incomplete"]
    assert rows[-1]["events"][-1]["kind"] == "recover"
    assert rows[-1]["elapsed"] == 2
