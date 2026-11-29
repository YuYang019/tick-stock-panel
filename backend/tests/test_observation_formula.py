import polars as pl

from app.factors.dsl import FACTOR_COLUMN, compile_formula


def test_single_series_uses_shared_window_and_explicit_fields():
    compiled = compile_formula(
        "ts_delta(balance, 1)", input_columns=frozenset({"balance"}), partition_by=None,
    )
    assert compiled.ok
    assert compiled.dependencies == {"balance"}
    assert compiled.input_windows == (("balance", 1),)
    assert compiled.frame_transform(pl.DataFrame({"balance": [10, 12, None, 16]}))[FACTOR_COLUMN].to_list() == [
        None, 2, None, None,
    ]


def test_explicit_objects_do_not_share_window_rows():
    compiled = compile_formula(
        "ts_mean(ts_delta(value, 1), 2)", input_columns=frozenset({"value"}), partition_by="instrument",
    )
    assert compiled.ok
    frame = pl.DataFrame({"instrument": ["index", "stock"] * 3, "value": [1, 30, 2, 20, 3, 10]})
    assert compiled.frame_transform(frame)[FACTOR_COLUMN].to_list() == [None, None, None, None, 1, -10]
    assert compiled.frame_transform(frame.drop("instrument")) is None


def test_observation_formula_has_no_implicit_factor_or_industry_lookup():
    fields = frozenset({"value"})
    assert not compile_formula("close", input_columns=fields).ok
    assert not compile_formula("group_mean(value, industry)", input_columns=fields).ok
    assert not compile_formula("rank(value)", input_columns=fields, partition_by=None).ok
