# /// script
# requires-python = ">=3.11"
# dependencies = ["alibabacloud-oss-v2==1.4.2", "httpx==0.28.1", "polars==1.44.1"]
# ///
"""Incrementally extend an existing private market-data/v1 raw catalog."""

import gzip
import hashlib
import io
import json
import logging
import os
import re
import sys
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import polars as pl

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from app.plugins.tushare.client import TushareClient  # noqa: E402

PREFIX = "market-data/v1/"
DAILY = (
    "daily",
    "daily_basic",
    "adj_factor",
    "stk_limit",
    "moneyflow",
    "top_list",
    "top_inst",
    "fund_daily",
)
FINANCE = ("income_vip", "balancesheet_vip", "cashflow_vip", "fina_indicator_vip")
MACRO = (
    "cn_gdp",
    "cn_cpi",
    "cn_ppi",
    "cn_pmi",
    "cn_m",
    "sf_month",
    "shibor",
    "shibor_lpr",
)
DATES = ("trade_date", "quarter", "month", "date", "ann_date", "end_date")
LOCAL = timezone(timedelta(hours=8))


def digest(data):
    return hashlib.sha256(data).hexdigest()


class Store:
    def __init__(self):
        import alibabacloud_oss_v2 as oss

        logging.getLogger("alibabacloud_oss_v2").setLevel(logging.CRITICAL)
        self.models = oss.models
        cfg = oss.config.load_default()
        cfg.region = os.environ["ALI_OSS_REGION"]
        cfg.credentials_provider = oss.credentials.StaticCredentialsProvider(
            os.environ["ALI_OSS_AK"], os.environ["ALI_OSS_SK"]
        )
        self.bucket = os.environ["ALI_OSS_BUCKET"]
        self.client = oss.Client(cfg)

    def latest(self):
        request = self.models.ListObjectsV2Request(
            bucket=self.bucket, prefix=PREFIX + "catalog/runs/"
        )
        return max(
            obj.key[len(PREFIX) :]
            for page in self.client.list_objects_v2_paginator().iter_page(request)
            for obj in page.contents or []
            if re.fullmatch(
                r"catalog/runs/\d{8}T\d{6}Z-[0-9a-f]{16}\.json\.gz",
                obj.key[len(PREFIX) :],
            )
        )

    def get(self, key):
        return self.client.get_object(
            self.models.GetObjectRequest(bucket=self.bucket, key=PREFIX + key)
        ).body.read()

    def put(self, key, data):
        try:
            self.client.put_object(
                self.models.PutObjectRequest(
                    bucket=self.bucket,
                    key=PREFIX + key,
                    body=data,
                    forbid_overwrite=True,
                    metadata={"sha256": digest(data)},
                )
            )
        except Exception:
            # An interrupted run may have already uploaded this exact object.
            if self.get(key) != data:
                raise


def calendar_days(frame, start, today):
    first, last = date.fromisoformat(start), date.fromisoformat(today)
    wanted = {
        (first + timedelta(days=i)).strftime("%Y%m%d")
        for i in range((last - first).days + 1)
    }
    if (
        len(frame) != len(wanted)
        or set(frame["cal_date"]) != wanted
        or not set(frame["is_open"]) <= {0, 1}
    ):
        raise ValueError("交易日历不完整")
    return sorted(frame.filter(pl.col("is_open") == 1)["cal_date"])


def jobs(files, days, today, baseline):
    covered = defaultdict(set)
    for r in files.values():
        api, params = r["api"], r["params"]
        part = r["key"].split("/")[-2]
        if part in ("history", "window", "symbol", "week", "month"):
            covered[api].update(params.get("dates", []))
            if params.get("trade_date"):
                covered[api].add(params["trade_date"])
        if api in FINANCE and part == "quarter":
            covered[api].add(params["period"])

    for day in days:
        for api in DAILY:
            if day not in covered[api] or (
                day in days[-2:] and f"{api}_history_{day}.json" in files
            ):
                yield api, "history", day
        if day > baseline:
            for api, part in (("fund_adj", "window"), ("index_daily", "symbol")):
                if day not in covered[api]:
                    yield api, part, day

    # Only close a period after Friday or the last calendar day of the month.
    for part, apis in (
        ("week", ("weekly", "index_weekly")),
        ("month", ("monthly", "index_monthly")),
    ):
        periods = {}
        for day in days:
            d = date.fromisoformat(day)
            periods[d.isocalendar()[:2] if part == "week" else day[:6]] = d
        for d in periods.values():
            end = (
                d + timedelta(days=4 - d.weekday())
                if part == "week"
                else (
                    (d.replace(day=28) + timedelta(days=4)).replace(day=1)
                    - timedelta(days=1)
                )
            )
            day = d.strftime("%Y%m%d")
            if day > baseline and end <= date.fromisoformat(today):
                for api in apis:
                    if day not in covered[api]:
                        yield api, part, day

    quarters = [
        str(y) + md
        for y in range(int(days[0][:4]), int(today[:4]) + 1)
        for md in ("0331", "0630", "0930", "1231")
        if days[0] <= str(y) + md < today
    ]
    for api in FINANCE:
        for q in quarters:
            if q in quarters[-2:] or q not in covered[api]:
                yield api, "quarter", q
    for api in MACRO:
        yield api, "ten-year", days[0]
    for api in ("stock_basic", "etf_basic"):
        yield api, "snapshot", today


def validate(api, part, day, df):
    if df.is_empty():
        raise ValueError("空结果")
    if part in ("history", "symbol", "week", "month", "window"):
        if set(df["trade_date"]) != {day} or df["ts_code"].null_count():
            raise ValueError("日期或代码异常")
        if api not in ("top_list", "top_inst") and df["ts_code"].n_unique() != len(df):
            raise ValueError("重复代码")
    if part == "snapshot" and (
        df["ts_code"].null_count() or df["ts_code"].n_unique() != len(df)
    ):
        raise ValueError("标的表代码缺失或重复")
    if part == "quarter" and set(df["end_date"]) != {day}:
        raise ValueError("报告期异常")


def read_job(client, files, job, today):
    api, part, day = job
    if part == "quarter":
        df = client.query_all(api, {"period": day})
    elif part in ("ten-year", "snapshot"):
        df = client.query_all(api)
        if part == "ten-year":
            field = next(c for c in ("quarter", "month", "date") if c in df.columns)

            def period(d):
                return {
                    "quarter": d[:4] + "Q" + str((int(d[4:6]) + 2) // 3),
                    "month": d[:6],
                    "date": d,
                }[field]

            df = df.filter(
                pl.col(field).is_between(pl.lit(period(day)), pl.lit(period(today)))
            )
    else:
        df = client.query_all(api, {"trade_date": day})
        if api.startswith("index_"):
            symbols = {
                r["params"]["ts_code"]
                for r in files.values()
                if r["api"] == api
                and "/symbol/" in r["key"]
                and "ts_code" in r["params"]
            }
            df = df.filter(pl.col("ts_code").is_in(sorted(symbols)))
            if set(df["ts_code"]) != symbols:
                raise ValueError("主要指数缺失")
    validate(api, part, day, df)
    return df


def save(store, files, job, df, today):
    api, part, day = job
    prefix = next(
        (
            r["key"].split("/")[1]
            for r in files.values()
            if r["api"] == api and r["key"].startswith("tushare/")
        ),
        "a_share",
    )
    slot = f"{api}_{part}_{day}.json"
    params = {"trade_date": day, "dates": [day]}
    if part == "quarter":
        params = {"period": day}
    if part in ("ten-year", "snapshot"):
        slot = next(
            k for k, r in files.items() if r["api"] == api and f"/{part}/" in r["key"]
        )
        params = {}
        if part == "ten-year":
            field = next(c for c in ("quarter", "month", "date") if c in df.columns)
            params = {
                "field": field,
                "from_value": df[field].min(),
                "to_value": df[field].max(),
            }
    old = files.get(slot)
    if old and part != "snapshot" and len(df) < old["rows"]:
        raise ValueError("返回行数减少，保留原分区")
    buf = io.BytesIO()
    df.write_parquet(buf, compression="zstd")
    data = buf.getvalue()
    sha = digest(data)
    if old:
        if old["sha256"] == sha:
            return False
        previous = store.get(old["key"])
        if digest(previous) != old["sha256"]:
            raise ValueError("旧分区校验失败")
        prior = pl.read_parquet(io.BytesIO(previous))
        if not set(prior.columns) <= set(df.columns):
            raise ValueError("字段缺失")
        if part == "snapshot":
            prior, df_sorted = prior.sort("ts_code"), df.sort("ts_code")
        else:
            df_sorted = df
        if prior.equals(df_sorted):
            return False
        if part == "ten-year" and not set(prior[field]) <= set(df[field]):
            raise ValueError("宏观历史缺失")
    tag = today if part in ("ten-year", "snapshot") else day
    key = f"tushare/{prefix}/{api}/{part}/{tag}-{sha[:16]}.parquet"
    rec = dict(
        api=api,
        key=key,
        asof=today,
        bytes=len(data),
        rows=len(df),
        sha256=sha,
        params=params,
    )
    for c in DATES:
        if c in df.columns:
            rec[c] = {"min": df[c].min(), "max": df[c].max()}
            break
    store.put(key, data)
    if digest(store.get(key)) != sha:
        raise ValueError("回读校验失败")
    files[slot] = rec
    return True


def publish(store, head, catalog, changed, today):
    all_files = catalog["files"].values()
    for api in changed:
        group = [r for r in all_files if r["api"] == api]
        coverage = catalog["coverage"].setdefault(api, {})
        dates = {d for r in group for d in r["params"].get("dates", [])}
        quarters = {r["params"]["period"] for r in group if "/quarter/" in r["key"]}
        coverage.update(
            files=len(group),
            rows=sum(r["rows"] for r in group),
            bytes=sum(r["bytes"] for r in group),
            days=len(dates),
            quarters=len(quarters),
        )
        spans = [
            r[c]
            for r in group
            if api not in MACRO or "/ten-year/" in r["key"]
            for c in ("trade_date", "quarter", "month", "date")
            if c in r
        ]
        if spans:
            coverage["dates"] = (
                min(s["min"] for s in spans) + "–" + max(s["max"] for s in spans)
            )
    catalog["total"].update(
        files=len(all_files),
        rows=sum(r["rows"] for r in all_files),
        bytes=sum(r["bytes"] for r in all_files),
    )
    catalog["asof"] = today
    data = gzip.compress(
        json.dumps(catalog, ensure_ascii=False, sort_keys=True).encode(), mtime=0
    )
    if store.latest() != head:
        raise RuntimeError("已有新清单，请重跑")
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    key = f"catalog/runs/{stamp}-{digest(data)[:16]}.json.gz"
    store.put(key, data)
    if store.get(key) != data:
        raise ValueError("清单回读失败")
    return key


def run(store, client, today):
    head = store.latest()
    data = store.get(head)
    if digest(data)[:16] != head.split("-")[-1].split(".")[0]:
        raise ValueError("清单校验失败")
    catalog = json.loads(gzip.decompress(data))
    files = catalog["files"]
    if catalog["asof"] > today:
        raise ValueError("清单日期晚于当前日期")
    baseline = catalog.setdefault("sync_baseline", catalog["asof"])
    start = min(
        d
        for r in files.values()
        if r["api"] == "daily"
        for d in r["params"].get("dates", [])
    )
    cal = client.query_all(
        "trade_cal", dict(exchange="SSE", start_date=start, end_date=today)
    )
    days = calendar_days(cal, start, today)
    print("交易日历", start, days[-1], len(days), flush=True)
    changed, failures = set(), []
    count = 0
    for job in list(jobs(files, days, today, baseline)):
        api, part, day = job
        try:
            df = read_job(client, files, job, today)
            if save(store, files, job, df, today):
                changed.add(api)
                count += 1
                print("已校验", api, part, day, len(df), flush=True)
        except Exception as exc:
            failures.append([api, part, day, type(exc).__name__])
            print("待补", *failures[-1], flush=True)
    if changed or failures != catalog.get("sync_pending", []):
        catalog["sync_pending"] = failures
        head = publish(store, head, catalog, changed, today)
    print("清单", head, "变更分区", count, "待补", len(failures))
    return int(bool(failures))


def main():
    for key in ("ALI_OSS_AK", "ALI_OSS_SK", "ALI_OSS_REGION", "ALI_OSS_BUCKET"):
        if not os.getenv(key):
            raise SystemExit("缺少环境变量 " + key)
    token = os.getenv("TUSHARE_TOKEN")
    if not token and os.getenv("TUSHARE_TOKEN_FILE"):
        token = Path(os.environ["TUSHARE_TOKEN_FILE"]).read_text().strip()
    if not token:
        raise SystemExit("请配置 TUSHARE_TOKEN 或 TUSHARE_TOKEN_FILE")
    client = TushareClient(token)
    try:
        return run(Store(), client, datetime.now(LOCAL).strftime("%Y%m%d"))
    except Exception as exc:
        raise SystemExit("同步中断 " + type(exc).__name__) from None
    finally:
        client.close()


if __name__ == "__main__":
    sys.exit(main())
