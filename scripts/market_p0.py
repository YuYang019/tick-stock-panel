# /// script
# requires-python = ">=3.11"
# dependencies = ["alibabacloud-oss-v2==1.4.2", "httpx==0.28.1", "polars==1.44.1"]
# ///
"""Versioned research companion to the Tushare raw archive."""

import argparse
import gzip
import io
import json
import os
import re
import tempfile
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

import polars as pl

if __package__:
    from . import checked, write_checked
    from .market_oss import ObjectStore, digest
    from .sync_market_archive import FINANCE, LOCAL, Store, TushareClient, calendar_days
else:
    from market import checked, write_checked
    from market_oss import ObjectStore, digest
    from sync_market_archive import FINANCE, LOCAL, Store, TushareClient, calendar_days

DC_START = "20241220"


def concept_days(days, baseline):
    available = [d for d in days if d >= DC_START]
    months = {d[:6]: d for d in available if d <= baseline}
    return sorted(
        set(months.values()) | {d for d in available if d >= baseline or d == DC_START}
    )


def check_day(frame, day, keys):
    if (
        not frame.height
        or set(frame["trade_date"]) != {day}
        or any(frame[c].null_count() for c in keys)
        or frame.n_unique(keys) != frame.height
    ):
        raise ValueError(f"{day} 分区为空、跨日、缺键或重复")


def members(client, day, codes, size=8000, cap=100000):
    # Tushare rejects offsets above 100000. Complete the boundary board
    # and remaining codes individually instead of dropping the last page.
    fields = "trade_date,ts_code,con_code"
    pages = []
    for start in range(0, cap + 1, size):
        page = client.query(
            "dc_member", dict(trade_date=day, limit=size, offset=start), fields=fields
        )
        if page.height:
            pages.append(page)
        if page.height < size:
            break
    else:
        prefix = pl.concat(pages)
        if not prefix["ts_code"].is_sorted():
            raise ValueError("东财分页顺序异常")
        last = prefix["ts_code"][-1]
        if last not in codes:
            raise ValueError("分页边界板块缺少目录")
        pages = [prefix.filter(pl.col("ts_code") < last)]

        def fetch(code):
            f = client.query_all(
                "dc_member", dict(trade_date=day, ts_code=code), fields=fields
            )
            if f.height and set(f["ts_code"]) != {code}:
                raise ValueError("东财板块参数失效")
            return f

        with ThreadPoolExecutor(max_workers=3) as pool:
            pages.extend(
                f
                for f in pool.map(fetch, sorted(c for c in codes if c >= last))
                if f.height
            )
        if len(pages) < 2 or last not in pages[1]["ts_code"]:
            raise ValueError("东财分页边界缺失")
    if not pages:
        raise ValueError(f"{day} 东财空数据")
    result = pl.concat(pages)
    check_day(result, day, ["ts_code", "con_code"])
    return result


def concept(client, day):
    index = client.query_all(
        "dc_index", dict(trade_date=day), fields="trade_date,ts_code,name,idx_type"
    )
    check_day(index, day, ["ts_code"])
    return index, members(client, day, index["ts_code"].to_list())


def adjustment(client, api, period, kind):
    f = client.query_all(api, dict(period=period, report_type=kind), page_size=5000)
    if f.height and (
        set(f["end_date"]) != {period}
        or set(f["report_type"]) != {kind}
        or f["ts_code"].null_count()
    ):
        raise ValueError(f"财报口径异常 {api} {period} {kind}")
    return f


def visible(frame, day):
    """Only dated records disclosed before the decision day. Retain all versions."""
    dates = [c for c in ["ann_date", "f_ann_date", "actual_date"] if c in frame.columns]
    return frame.with_columns(known_on=pl.max_horizontal(dates)).filter(
        pl.all_horizontal([pl.col(c).str.contains(r"^\d{8}$") for c in dates]),
        pl.col("known_on") < day,
        pl.col("end_date") < day,
    )


def features(daily, st, sw, stocks, minimum=120):
    """One row per reported stock-day. Missing listing or membership stays unknown."""
    code = pl.col("ts_code")
    day = pl.col("trade_date")
    a = (
        daily.join(
            st.with_columns(is_st=pl.lit(True)),
            on=["ts_code", "trade_date"],
            how="left",
            validate="1:1",
        )
        .join(stocks, on="ts_code", how="left", validate="m:1")
        .with_columns(
            pl.col("is_st").fill_null(False),
            listed=(day >= pl.col("list_date"))
            & (pl.col("delist_date").is_null() | (day < pl.col("delist_date")))
            & (~code.str.ends_with(".BJ") | (day >= "20211115")),
        )
        .sort("ts_code", "trade_date")
        .join_asof(
            sw.sort("ts_code", "in_date"),
            by="ts_code",
            left_on="trade_date",
            right_on="in_date",
            strategy="backward",
            check_sortedness=False,
        )
    )
    ranks = []
    for field in ("pe_ttm", "pb", "total_mv"):
        valid = pl.when(pl.col("listed") & (pl.col(field) > 0)).then(pl.col(field))
        rank = valid.rolling_rank(750, method="max", min_samples=minimum)
        n = valid.is_not_null().cast(pl.UInt16).rolling_sum(750, min_samples=1)
        ranks.append(
            pl.when(valid.is_not_null())
            .then((rank / n).over("ts_code"))
            .cast(pl.Float32)
            .alias(field + "_pct")
        )
    return a.select(
        "ts_code",
        "trade_date",
        "listed",
        "is_st",
        pl.when(pl.col("out_date").is_null() | (day <= pl.col("out_date")))
        .then(pl.col("l1_code"))
        .alias("l1_code"),
        *ranks,
    )


def derive(inputs, first):
    def read(name, cols):
        return pl.concat(
            [pl.read_parquet(f, columns=cols) for f in inputs[name]],
            how="vertical_relaxed",
        )

    st = read("stock_st", ["ts_code", "trade_date"])
    sw = read("index_member_all", ["ts_code", "in_date", "out_date", "l1_code"])
    stocks = read("stock_basic", ["ts_code", "list_date", "delist_date"])
    cols = ["ts_code", "trade_date", "pe_ttm", "pb", "total_mv"]
    daily = read("daily_basic", cols).sort("ts_code", "trade_date")
    year = pl.col("trade_date").str.slice(0, 4)
    tail = daily.head(0)
    for y in sorted(daily.select(year.unique()).to_series()):
        current = daily.filter(year == y)
        batch = pl.concat([tail, current])
        if y >= first[:4]:
            f = features(batch, st, sw, stocks).filter(
                year == y, pl.col("trade_date") >= first
            )
            for (month,), df in (
                f.with_columns(month=pl.col("trade_date").str.slice(0, 6))
                .partition_by("month", include_key=False, as_dict=True)
                .items()
            ):
                yield month, df.sort("trade_date", "ts_code")
        tail = batch.group_by("ts_code").tail(749).select(cols)


PREFIX = "p0/v1/"
COMMITS = PREFIX + "commits/"


def path(root, r):
    sha = r["sha256"]
    if not re.fullmatch("[0-9a-f]{64}", sha):
        raise ValueError("摘要无效")
    if r["key"] != f"{PREFIX}objects/{sha}.parquet" and not re.fullmatch(
        r"v1/tushare/\w+/\w+/\w+/[\w-]+-" + sha[:16] + r"\.parquet", r["key"]
    ):
        raise ValueError("数据对象路径无效")
    return root / "objects" / (sha + ".parquet")


def paths(root, manifest):
    result = defaultdict(list)
    for slot, r in sorted(manifest["files"].items()):
        result[slot.split("/")[0]].append(path(root, r))
    return result


def atomic(dest, data):
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=dest.parent, delete=False) as f:
        f.write(data)
    Path(f.name).replace(dest)


def stage(root, files, slot, frame):
    buf = io.BytesIO()
    frame.write_parquet(buf, compression="zstd")
    data = buf.getvalue()
    sha = digest(data)
    r = dict(key=f"{PREFIX}objects/{sha}.parquet", sha256=sha, rows=len(frame))
    files[slot] = r
    dest = path(root, r)
    if not dest.exists():
        atomic(dest, data)


def latest(store):
    return max(
        (
            int(Path(k).stem)
            for k in store.keys(COMMITS)
            if re.fullmatch(COMMITS + r"\d{12}\.json", k)
        ),
        default=0,
    )


def load(store, version=None):
    version = version or latest(store)
    if not version:
        return None
    ref = json.loads(store.get(f"{COMMITS}{version:012d}.json"))
    sha = ref["sha256"]
    if not re.fullmatch("[0-9a-f]{64}", sha):
        raise ValueError("清单引用无效")
    data = checked(store.get(f"{PREFIX}manifests/{sha}.json.gz"), sha)
    m = json.loads(gzip.decompress(data))
    if m["version"] != version:
        raise ValueError("版本不一致")
    return m


def parallel(fn, items):
    with ThreadPoolExecutor(max_workers=5) as pool:
        list(pool.map(fn, items))


def download(store, root, records):
    def fetch(r):
        dest = path(root, r)
        if not dest.exists():
            data = checked(store.get(r["key"]), r["sha256"])
            atomic(dest, data)
        checked(dest.read_bytes(), r["sha256"])

    parallel(fetch, records)


def restore(store, root, m):
    download(store, root, m["files"].values())
    atomic(root / "current.json", json.dumps(m, sort_keys=True).encode())


def publish(store, root, m, previous):
    prior = previous["files"] if previous else {}

    def push(item):
        slot, r = item
        data = checked(path(root, r).read_bytes(), r["sha256"])
        if r != prior.get(slot) and r["key"].startswith(PREFIX):
            write_checked(store, r["key"], data)

    parallel(push, m["files"].items())
    if previous and all(previous.get(k) == v for k, v in m.items()):
        return previous
    base = previous["version"] if previous else 0
    if latest(store) != base:
        raise ValueError("发布期间已有新版本")
    version = base + 1
    m = dict(m, version=version, created=datetime.now(LOCAL).isoformat())
    data = gzip.compress(json.dumps(m, sort_keys=True).encode(), mtime=0)
    sha = digest(data)
    write_checked(store, f"{PREFIX}manifests/{sha}.json.gz", data)
    write_checked(
        store, f"{COMMITS}{version:012d}.json", json.dumps(dict(sha256=sha)).encode()
    )
    return load(store, version)


def raw_index(raw):
    head = raw.latest()
    body = raw.get(head)
    if digest(body)[:16] != head.split("-")[-1].split(".")[0]:
        raise ValueError("v1 清单摘要不一致")
    catalog = json.loads(gzip.decompress(body))
    files = {}
    days = set()
    periods = defaultdict(set)
    wanted = {
        "daily_basic": "history",
        "stock_st": "window",
        "disclosure_date": "quarter",
        **{api: "quarter" for api in FINANCE},
    }
    for r in catalog["files"].values():
        api = r["api"]
        if r["key"].split("/")[-2] != wanted.get(api):
            continue
        if api == "daily_basic":
            dates = r["params"]["dates"]
            slot = min(dates)
            days.update(dates)
        elif api == "stock_st":
            slot = r["params"]["start_date"]
        else:
            slot = r["params"].get("period") or r["params"]["end_date"]
            periods[api].add(slot)
        name = api + "/" + slot
        if name in files:
            raise ValueError("原始归档分区冲突 " + name)
        files[name] = dict(key="v1/" + r["key"], sha256=r["sha256"], rows=r["rows"])
    quarters = sorted(periods["income_vip"])
    if not quarters or any(periods[a] != set(quarters) for a in FINANCE):
        raise ValueError("请先补齐 v1 财报")
    return head, files, sorted(days), quarters


def reference(client):
    fields = "ts_code,symbol,name,area,industry,market,exchange,curr_type,list_status,list_date,delist_date,is_hs"
    for status in "LDPG":
        stocks = client.query_all(
            "stock_basic", dict(list_status=status), fields=fields
        )
        if stocks.height or status in "LD":
            yield "stock_basic/" + status, stocks
    for status in "NY":
        yield (
            "index_member_all/" + status,
            client.query_all("index_member_all", dict(is_new=status)),
        )
    yield "namechange/all", client.query_all("namechange")


def read_dates(root, files, api):
    counts = {}
    for slot, r in files.items():
        if slot.startswith(api + "/"):
            f = pl.read_parquet(path(root, r), columns=["trade_date", "ts_code"])
            if (
                f.height != r["rows"]
                or not f.height
                or f.n_unique() != len(f)
                or sum(f.null_count().row(0))
            ):
                raise ValueError("主键或行数异常 " + slot)
            for day, n in f.group_by("trade_date").len().rows():
                if day in counts:
                    raise ValueError("重复日期 " + day)
                counts[day] = n
    return counts


def validate(root, m, days):
    files = m["files"]
    counts = read_dates(root, files, "daily_basic")
    if sorted(counts) != days or counts != read_dates(root, files, "features"):
        raise ValueError("估值、特征与交易日历不符")
    if sorted(read_dates(root, files, "stock_st")) != days:
        raise ValueError("ST 缺交易日")
    for day in concept_days(days, m["baseline"]):
        for api, keys in [
            ("dc_index", ["ts_code"]),
            ("dc_member", ["ts_code", "con_code"]),
        ]:
            check_day(pl.read_parquet(path(root, files[api + "/" + day])), day, keys)


def sync(store, raw, client, root, full=False, *, target=None, before_publish=None):
    prev = load(store)
    old = prev["files"] if prev else {}
    head, files, days, quarters = raw_index(raw)
    end = days[-1]
    if target is not None and end != target:
        raise ValueError("原始估值日期与盘后目标不一致")
    if prev and (end < prev["end"] or days[0] != prev["start"]):
        raise ValueError("归档窗口倒退或起点变化")
    calendar = client.query_all(
        "trade_cal", dict(exchange="SSE", start_date=days[0], end_date=end)
    )
    if days != calendar_days(calendar, days[0], end):
        raise ValueError("v1 估值缺交易日，请先同步原始归档")
    baseline = prev["baseline"] if prev else end
    for slot, r in old.items():
        if not r["key"].startswith(PREFIX) or slot.startswith(
            ("stock_basic/", "index_member_all/")
        ):
            continue
        if slot.startswith("disclosure_date/"):
            # A refreshed publication date must survive after the quarter
            # rolls out of the two-quarter refresh window.
            files[slot] = r
        else:
            files.setdefault(slot, r)
    download(store, root, files.values())
    for slot, df in reference(client):
        if not df.height or df["ts_code"].null_count():
            raise ValueError("参考表异常 " + slot)
        stage(root, files, slot, df.sort(df.columns))
    covered = read_dates(root, files, "stock_st")
    for day in days:
        if day not in covered:
            df = client.query_all("stock_st", dict(trade_date=day))
            check_day(df, day, ["ts_code"])
            stage(root, files, "stock_st/" + day, df)
    for day in concept_days(days, baseline):
        if "dc_member/" + day not in files or full or day == end:
            a, b = concept(client, day)
            stage(root, files, "dc_index/" + day, a)
            stage(root, files, "dc_member/" + day, b)
    for q in quarters:
        slot = "disclosure_date/" + q
        if slot not in files or q in quarters[-2:] or full:
            df = client.query_all("disclosure_date", dict(end_date=q))
            if not df.height or set(df["end_date"]) != {q}:
                raise ValueError("披露日异常 " + q)
            if slot not in files or not df.equals(
                pl.read_parquet(path(root, files[slot]))
            ):
                stage(root, files, slot, df)
        for api in FINANCE[:3]:
            for kind in "45":
                slot = f"{api}_adjust/{q}-{kind}"
                if slot not in files or q in quarters[-5:] or full:
                    df = adjustment(client, api, q, kind)
                    stage(root, files, slot, df)
    first = changed_month(old, files)
    if first:
        for month, df in derive(paths(root, dict(files=files)), first):
            stage(root, files, "features/" + month, df)
    for slot, r in old.items():
        if slot.startswith(
            (
                "stock_basic/",
                "index_member_all/",
                "namechange/",
                "dc_member/",
                "dc_index/",
            )
        ):
            continue
        if slot not in files or files[slot]["rows"] < r["rows"]:
            raise ValueError("分区缩减 " + slot)
    m = dict(
        files=files,
        source=head,
        start=days[0],
        end=end,
        baseline=baseline,
        days=len(days),
    )
    validate(root, m, days)
    if before_publish:
        before_publish(m)
    if raw.latest() != head:
        raise ValueError("研究计算期间原始归档已变化")
    version = publish(store, root, m, prev)
    restore(store, root, version)
    return version


def changed_month(old, files):
    first = None
    for slot in old.keys() | files.keys():
        if old.get(slot) == files.get(slot):
            continue
        table, stamp = slot.split("/")
        if table in ("stock_basic", "index_member_all"):
            return "000000"
        if table in ("daily_basic", "stock_st"):
            first = min(first or stamp[:6], stamp[:6])
    return first


def snapshot(root, m, day):
    """At-close research input. Never substitute a current membership for a missing interval."""
    if not re.fullmatch(r"\d{8}", day) or not m["start"] <= day <= m["end"]:
        raise ValueError("日期超出归档")
    files = m["files"]
    f = pl.read_parquet(path(root, files["features/" + day[:6]])).filter(
        pl.col("trade_date") == day
    )
    if not f.height:
        raise ValueError("非交易日")
    slot = max(
        k for k in files if k.startswith("daily_basic/") and k.split("/")[1] <= day
    )
    d = pl.read_parquet(path(root, files[slot])).filter(pl.col("trade_date") == day)
    return f.join(d, on=["ts_code", "trade_date"], how="left", validate="1:1")


def filings(root, m, day, api, period):
    """Keep all disclosed variants separate, including pre/post-adjustment records."""
    if not re.fullmatch(r"\d{8}", day) or not m["start"] <= day <= m["end"]:
        raise ValueError("日期超出归档")
    slots = [f"{api}/{period}"]
    if api in FINANCE[:3]:
        slots.extend(f"{api}_adjust/{period}-{k}" for k in "45")
    frames = []
    for key in slots:
        df = pl.read_parquet(path(root, m["files"][key]))
        if df.height:
            frames.append(visible(df, day))
    return pl.concat(frames, how="diagonal_relaxed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "action", choices=["sync", "restore", "verify", "snapshot", "filings"]
    )
    parser.add_argument("root", type=Path)
    parser.add_argument("--version", type=int)
    parser.add_argument(
        "--full", action="store_true", help="重取历史东财截面和调整财报"
    )
    parser.add_argument("--day")
    parser.add_argument("--api", choices=[*FINANCE, "disclosure_date"])
    parser.add_argument("--period")
    parser.add_argument("--output", type=Path)
    a = parser.parse_args()
    if a.action in ("snapshot", "filings"):
        if not a.day or not a.output or a.output.exists() or a.version:
            parser.error("使用本地当前版本，指定 --day 和不存在的 --output")
        m = json.loads((a.root / "current.json").read_text())
        if a.action == "filings":
            if not a.api or not a.period:
                parser.error("请指定 --api 和 --period")
            result = filings(a.root, m, a.day, a.api, a.period)
        else:
            result = snapshot(a.root, m, a.day)
        result.write_parquet(a.output)
    else:
        store = ObjectStore("market-data/")
        if a.action == "sync":
            if a.version:
                parser.error("同步基于远端最新版")
            client = TushareClient(os.environ["TUSHARE_TOKEN"])
            try:
                m = sync(store, Store(), client, a.root, a.full)
            finally:
                client.close()
        else:
            m = load(store, a.version)
            if not m:
                raise ValueError("没有可用版本")
            if a.action == "restore":
                restore(store, a.root, m)
            else:

                def verify(r):
                    checked(path(a.root, r).read_bytes(), r["sha256"])
                    checked(store.get(r["key"]), r["sha256"])

                parallel(verify, m["files"].values())
    print("P0", m["version"], m["start"], m["end"], m["days"], len(m["files"]))


if __name__ == "__main__":
    main()
