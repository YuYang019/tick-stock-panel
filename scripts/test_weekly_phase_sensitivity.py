import pandas as pd
from weekly_phase_sensitivity import variants


def test_exclude_one_characteristic_at_a_time_and_rerank_before_head():
    d = pd.DataFrame(
        dict(
            day="2026-09-18",
            symbol=list("abcdefghijkl"),
            r13=range(12),
            runup=[0.1] * 10 + [1, 1.2],
            return_watch=True,
            risk=False,
            strict=False,
            sigma=list(range(10, 0, -1)) + [11, 12],
            keep_watch=False,
            mature=False,
        )
    )
    result = variants(d)
    assert result["base"].symbol.tolist() == list("lkjihgfedc")
    assert result["skip_run"].symbol.tolist() == list("jihgfedcba")
    assert result["skip_q4"].symbol.tolist() == list("jihgfedcb")
    for key, group in variants(d.assign(mature=True, keep_watch=True)).items():
        pd.testing.assert_frame_equal(result[key], group)
