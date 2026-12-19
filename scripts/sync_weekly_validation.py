# /// script
# requires-python = ">=3.11"
# dependencies = ["alibabacloud-oss-v2==1.4.2", "httpx==0.28.1", "polars==1.44.1"]
# ///
"""Prepare only the dated calendar, trading limits and suspensions for Weekly Desk.

Local input is useful for a restored raw archive. Remote mode reads the existing
OSS catalog, fetches only missing objects and closes its suspension tail via
Tushare. There are no writes to OSS, the panel, P0 or the user's account.
"""

import argparse
from datetime import date, timedelta
import gzip
import json
import os
from pathlib import Path
import re
import shutil
import tempfile

import polars as pl

if __package__:
    from .market_oss import digest
else:
    from market_oss import digest

FIELDS = {
    "stk_limit": ["ts_code", "trade_date", "up_limit", "down_limit"],
    "suspend_d": ["ts_code", "trade_date", "suspend_type", "suspend_timing"],
}


def _files(raw, name):
    return sorted((raw / name).glob("*.parquet"))


def _check(raw, first, end):
    cal = pl.read_parquet(raw / "cal.parquet")
    if "exchange" in cal.columns:
        cal = cal.filter(pl.col("exchange") == "SSE")
    dates = {
        str(d): i
        for d, i in cal.select("cal_date", "is_open").iter_rows()
        if i in (0, 1)
    }
    if len(dates) != len(cal):
        raise ValueError("日历存在缺项或重复日期")
    natural = [
        (first + timedelta(days=i)).strftime("%Y%m%d")
        for i in range((end - first).days + 1)
    ]
    if not natural or not all(d in dates for d in natural):
        raise ValueError("交易日历未覆盖所需时间")
    for api, columns in FIELDS.items():
        files = _files(raw, api)
        if not files:
            raise ValueError("缺少 " + api)
        data = (
            pl.scan_parquet(files, hive_partitioning=False)
            .select(*columns)
            .filter(pl.col("trade_date").is_in(natural))
        )
        if api == "stk_limit":
            rows = (
                data.group_by("trade_date")
                .agg(pl.len(), pl.col("ts_code").drop_nulls().n_unique())
                .collect()
            )
            if set(rows["trade_date"]) != {d for d in natural if dates[d]} or any(
                rows["len"] != rows["ts_code"]
            ):
                raise ValueError("限价缺交易日或有重复代码")
        elif data.select(pl.col("ts_code").null_count()).collect().item():
            raise ValueError("停牌记录缺代码")


def _link(p, target):
    try:
        os.link(p, target)
    except OSError:
        shutil.copyfile(p, target)


def _remote(folder, stage, first, end, *, store=None, token=None):
    if __package__:
        from .sync_market_archive import Store, TushareClient
    else:
        from sync_market_archive import Store, TushareClient

    store = store or Store()
    key = store.latest()
    payload = store.get(key)
    if digest(payload)[:16] != key.split("-")[-1].split(".")[0]:
        raise ValueError("清单签名不一致")
    catalog = json.loads(gzip.decompress(payload))
    cache = folder / "cache"
    cache.mkdir(exist_ok=True)
    covered = set()
    for record in catalog["files"].values():
        api = record["api"]
        if (
            api not in FIELDS
            or ("/history/" if api == "stk_limit" else "/year/") not in record["key"]
        ):
            continue
        sha = record["sha256"]
        if not re.fullmatch(r"[0-9a-f]{64}", sha):
            raise ValueError("原始对象校验格式错误")
        obj = cache / (sha + ".parquet")
        if not obj.exists() or digest(obj.read_bytes()) != sha:
            data = store.get(record["key"])
            if digest(data) != sha:
                raise ValueError("原始对象签名不一致")
            tmp = stage / (sha + ".tmp")
            tmp.write_bytes(data)
            tmp.replace(obj)
        # Short local names keep the full revision path under Windows MAX_PATH.
        dest = stage / api / (sha[:20] + '.parquet')
        if dest.exists():
            if digest(dest.read_bytes()) != sha:
                raise ValueError('验证输入文件名冲突')
        else:
            _link(obj, dest)
        if api == "suspend_d":
            params = record["params"]
            d = date.fromisoformat(params["start_date"])
            last = date.fromisoformat(params["end_date"])
            while d <= last:
                covered.add(d)
                d += timedelta(days=1)
    client = TushareClient(token or os.environ["TUSHARE_TOKEN"])
    try:
        cal = client.query_all(
            "trade_cal",
            dict(
                exchange="SSE",
                start_date=first.strftime("%Y%m%d"),
                end_date=(end + timedelta(days=max(0, 4 - end.weekday()))).strftime(
                    "%Y%m%d"
                ),
            ),
        )
        cal.write_parquet(stage / "cal.parquet")
        for day, is_open in cal.select("cal_date", "is_open").iter_rows():
            d = date.fromisoformat(day)
            if not is_open or d > end or d in covered:
                continue
            obj = cache / ("suspend-" + day + ".parquet")
            if not obj.exists() or d >= end - timedelta(days=7):
                df = client.query_all(
                    "suspend_d",
                    dict(trade_date=day),
                    fields=",".join(FIELDS["suspend_d"]),
                )
                if len(df):
                    if set(df["trade_date"]) != {day}:
                        raise ValueError("停牌日期异常")
                    df = df.select(
                        pl.col(c).cast(pl.String) for c in FIELDS["suspend_d"]
                    )
                else:
                    df = pl.DataFrame(
                        schema={c: pl.String for c in FIELDS["suspend_d"]}
                    )
                tmp = stage / (day + ".tmp")
                df.write_parquet(tmp)
                tmp.replace(obj)
            _link(obj, stage / "suspend_d" / obj.name)
    finally:
        client.close()


def publish(root, local=None, through=None, *, store=None, token=None, panel=None, activate=True):
    panel = panel or json.loads((root / "research/p0/current.json").read_bytes())
    first = date.fromisoformat(
        min(
            p.parent.name[5:]
            for p in (root / "kline_daily").glob("date=*/part.parquet")
        )
    )
    end = date.fromisoformat(panel["end"])
    folder = root / "research/weekly-validation-inputs"
    folder.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=folder) as temp:
        stage = Path(temp) / "stage"
        for api in FIELDS:
            (stage / api).mkdir(parents=True)
        if local:
            if not through or through < end:
                raise ValueError("确认稀疏停牌表的归档截止日，需覆盖 P0")
            for api in FIELDS:
                for p in _files(local, api):
                    shutil.copyfile(p, stage / api / p.name)
            shutil.copyfile(local / "cal.parquet", stage / "cal.parquet")
        else:
            if store is None:
                _remote(folder, stage, first, end)
            else:
                _remote(folder, stage, first, end, store=store, token=token)
        _check(stage, first, end)
        hashes = {
            p.relative_to(stage).as_posix(): digest(p.read_bytes())
            for p in sorted(stage.rglob("*.parquet"))
        }
        meta = json.dumps(
            dict(first=str(first), through=str(end), files=hashes), sort_keys=True
        ).encode()
        rev = digest(meta)
        dest = folder / rev
        (stage / "coverage.json").write_bytes(meta)
        if not dest.exists():
            stage.rename(dest)
        if (dest / "coverage.json").read_bytes() != meta or any(
            digest((dest / name).read_bytes()) != val for name, val in hashes.items()
        ):
            raise ValueError("验证数据未通过回读")
        if not activate:
            return rev
        pointer = Path(temp) / "pointer"
        pointer.write_text(json.dumps(dict(revision=rev)))
        pointer.replace(folder / "current.json")
        return rev


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path, help="宿主 DATA_DIR")
    parser.add_argument(
        "--local", type=Path, help="已有 cal.parquet、stk_limit 和 suspend_d 的目录"
    )
    parser.add_argument(
        "--through", type=date.fromisoformat, help="本地停牌数据实际覆盖到的日期"
    )
    args = parser.parse_args()
    print("验证输入已发布", publish(args.root, args.local, args.through))
