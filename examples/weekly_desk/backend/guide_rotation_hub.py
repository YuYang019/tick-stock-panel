"""Optional local corroboration. No requests, config writes or changes to a price signal."""

from datetime import date, datetime, time, timedelta, timezone

import polars as pl

_CN = timezone(timedelta(hours=8))
_COLLECTOR = "hub_capital_flow.intraday"


def _source(root):
    # Do not call load_all(), which can run a migration on legacy installations.
    from app.services.ext_data import ExtConfigStore

    store = ExtConfigStore(root.parent)
    sources = []
    for directory in root.iterdir():
        path = directory / "config.json"
        if directory.is_symlink() or path.is_symlink() or not path.is_file():
            continue
        cfg = store.get(directory.name)
        if (
            cfg
            and cfg.id == directory.name
            and cfg.mode == "timeseries"
            and cfg.pull
            and cfg.pull.enabled is True
            and cfg.pull.collector == _COLLECTOR
            and cfg.pull.time_field == "采集时间"
        ):
            sources.append((directory, cfg.pull.field_map or {}))
    return sources


def _observations(file, mapping, day, cutoff):
    # Re-importing an old archive today cannot prove that it was available then.
    before = file.stat()
    if datetime.fromtimestamp(before.st_mtime, _CN) > cutoff:
        raise ValueError("late publication")
    if mapping and not {"date", "net"}.issubset(mapping):
        raise ValueError("unknown field contract")
    net = mapping.get("net", "主力净流入")
    business_day = mapping.get("date", "日期")
    scan = pl.scan_parquet(file, glob=False, hive_partitioning=False)
    columns = ["symbol", business_day, net, "采集时间", "盘次"]
    if "__hub_partial__" in scan.collect_schema():
        columns.append("__hub_partial__")
    df = scan.select(columns).filter(pl.col("盘次") == "收盘").collect()
    if (
        df.is_empty()
        or df["symbol"].null_count()
        or df["symbol"].n_unique() != df.height
        or df[business_day].null_count()
        or not (df[business_day].cast(pl.String) == day).all()
        or df["采集时间"].n_unique() != 1
        or not df.schema[net].is_numeric()
        or (
            "__hub_partial__" in columns
            and df["__hub_partial__"].drop_nulls().cast(pl.Boolean).any()
        )
    ):
        raise ValueError("incomplete or ambiguous close")
    stamp = datetime.fromisoformat(str(df["采集时间"][0]))
    if stamp.tzinfo is None:
        raise ValueError("timezone required")
    local = stamp.astimezone(_CN)
    if local.date().isoformat() != day or local.time() < time(15, 10) or local > cutoff:
        raise ValueError("wrong close")
    after = file.stat()
    if (after.st_mtime_ns, after.st_size) != (before.st_mtime_ns, before.st_size):
        raise ValueError("changing archive")
    valid = df.filter(pl.col(net).is_finite())
    if valid.is_empty():
        raise ValueError("no finite readings")
    return dict(valid.select("symbol", pl.col(net) > 0).iter_rows())


def hub_close(root, observation, day):
    """Only the preceding session's final, already saved, direct Hub archive is eligible."""

    def missing(note):
        return {"status": "missing", "day": day, "note": note}, {}

    folder = root / "ext_data"
    try:
        if not folder.is_dir() or folder.is_symlink():
            return missing("未接入资金流，以下仅看量价。")
        tables = _source(folder)
        if not tables:
            return missing("未启用可辨认的本地资金流归档，仅看量价。")
        if len(tables) != 1:
            return missing("多个资金流来源，未合并。")
        directory, mapping = tables[0]
        if date.fromisoformat(day) >= observation:
            return missing("前一交易日待核对。")
        file = directory / "timeseries" / ("date=" + day) / "part.parquet"
        if not file.is_file() or any(
            x.is_symlink() for x in (file, file.parent, file.parent.parent)
        ):
            return missing("前一交易日的收盘资金流归档缺失。")
        values = _observations(
            file, mapping, day, datetime.combine(observation, time(15), _CN)
        )
    except (
        ImportError,
        ValueError,
        KeyError,
        OSError,
        OverflowError,
        TypeError,
        AttributeError,
        pl.exceptions.PolarsError,
    ):
        return missing("收盘归档不完整、时间不符或晚到，仅看量价。")
    return {
        "status": "ok",
        "day": day,
        "note": "资金流取前一交易日收盘净额为正的家数，仅作旁证。",
    }, values
