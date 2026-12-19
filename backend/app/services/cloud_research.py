"""Complete a dated weekly release from the panel's verified closing prices."""

import gzip
import json
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta

from app.market_time import cn_now
from app.plugins.tushare.provider import get_api_key
from app.services.cloud_archive import commit, encode, market, read, restore_research, write
from app.services.daily_readiness import check_ready

PREFIX = "weekly-validation/v1/"


class ResearchPendingError(ValueError):
    pass


def _claim(store, day, device, now):
    # Expiring, immutable slots allow a different machine to recover an abandoned run.
    key = f"{PREFIX}owners/{day}/{int(now.timestamp()) // 1800}.json"
    owner = encode({"device": device})
    if key not in set(store.keys(key)):
        try:
            commit(store, key, owner)
        except Exception:
            if key not in set(store.keys(key)):
                raise
    if store.get(key) != owner:
        raise ResearchPendingError("另一台设备正在更新周线数据")


def _catalog(raw):
    key = raw.latest()
    data = raw.get(key)
    if market.digest(data)[:16] != key.rsplit("-", 1)[1].split(".")[0]:
        raise ValueError("原始归档清单校验失败")
    return json.loads(gzip.decompress(data))["files"].values()


def _prepare_validation(root, store, raw, token, panel):
    from _tsp_market_archive import sync_weekly_validation as inputs

    folder = root / "research/weekly-validation-inputs"
    rev = inputs.publish(root, store=raw, token=token, panel=panel, activate=False)
    dest = folder / rev
    coverage = json.loads(market.checked((dest / "coverage.json").read_bytes(), rev))
    references = {r["sha256"]: "v1/" + r["key"] for r in _catalog(raw) if r["api"] in inputs.FIELDS}
    # Reference immutable v1 limits/suspensions; only store new calendar and tail bytes.
    objects = {}
    for name, sha in coverage["files"].items():
        if sha in objects:
            continue
        if sha in references:
            objects[sha] = references[sha]
        else:
            key = f"{PREFIX}objects/{sha}.parquet"
            if key not in set(store.keys(key)):
                commit(store, key, market.checked((dest / name).read_bytes(), sha))
            else:
                market.checked(store.get(key), sha)
            objects[sha] = key
    return {"revision": rev, "coverage": coverage, "objects": objects}


def _activate(root, store, doc, target):
    from _tsp_market_archive import sync_weekly_validation as inputs

    coverage = doc["coverage"]
    revision = doc["revision"]
    meta = json.dumps(coverage, sort_keys=True).encode()
    market.checked(meta, revision)
    if coverage["through"] != target.isoformat() or "cal.parquet" not in coverage["files"]:
        raise ValueError("周线验证日期不匹配")
    folder = market.safe(root, "research/weekly-validation-inputs")
    current = market.safe(folder, "current.json")
    previous = read(current, {})
    if previous:
        old = previous["revision"]
        if not market.SHA.fullmatch(old):
            raise ValueError("本机验证版本异常")
        old_doc = read(market.safe(folder, f"{old}/coverage.json"), {})
        if old_doc.get("through", "") > target.isoformat():
            raise ValueError("拒绝覆盖较新的验证输入")
    dest = market.safe(folder, revision)
    files = coverage["files"]

    def fetch(name):
        sha = files[name]
        if not market.SHA.fullmatch(sha) or not re.fullmatch(
            r"cal\.parquet|(?:stk_limit|suspend_d)/(?:[a-f0-9]{20}|suspend-\d{8})\.parquet", name
        ):
            raise ValueError("验证文件路径异常")
        key = doc["objects"][sha]
        if key != f"{PREFIX}objects/{sha}.parquet" and not re.fullmatch(
            r"v1/tushare/\w+/(?:stk_limit|suspend_d)/(?:history|year)/[\w-]+-"
            + sha[:16]
            + r"\.parquet",
            key,
        ):
            raise ValueError("验证对象引用异常")
        path = market.safe(dest, name)
        if path.exists() and market.digest(path.read_bytes()) == sha:
            return
        cache = market.safe(folder, "cache/" + sha + ".parquet")
        data = cache.read_bytes() if cache.exists() else None
        if data is None or market.digest(data) != sha:
            data = market.checked(store.get(key), sha)
            market.atomic_write(cache, data)
        market.atomic_write(path, data)

    with ThreadPoolExecutor(4) as pool:
        list(pool.map(fetch, files))
    if {p.relative_to(dest).as_posix() for p in dest.rglob("*.parquet")} != set(files):
        raise ValueError("验证目录包含未知分区")
    inputs._check(dest, date.fromisoformat(coverage["first"]), target)
    if read(current, {}) != previous:
        raise ValueError("验证数据已变化")
    market.atomic_write(dest / "coverage.json", meta)
    if previous.get("revision") != revision:
        write(current, {"revision": revision})
    return coverage["through"]


def refresh(root, store, connection, device, day, phase, *, now=None):
    from _tsp_market_archive import market_p0 as p0
    from _tsp_market_archive import sync_market_archive as raw

    now = now or cn_now()
    target = date.fromisoformat(day)
    if target > now.date() or (target == now.date() and now.hour < 15):
        raise ResearchPendingError("等待收盘")
    ready = check_ready(root, target, check_index=True)
    if not ready.ready or ready.daily_latest != day or ready.enriched_latest != day:
        raise ResearchPendingError("等待本地日线和指标就绪")
    end = target.strftime("%Y%m%d")
    panel = p0.load(store)
    if not panel or panel["end"] > end:
        raise ResearchPendingError("等待行情和研究归档对齐")
    token = get_api_key()
    prepared = None
    source = None
    if panel["end"] < end:
        if not token:
            raise ResearchPendingError("等待其他设备发布 P0，或配置 Tushare")
        _claim(store, end, device, now)
        source = raw.Store(connection=connection)
        phase("Tushare 估值与限价")
        client = raw.TushareClient(token)
        try:
            if raw.run(source, client, end, research_only=True):
                raise ResearchPendingError("Tushare 分区尚未齐全")

            def prepare(candidate):
                nonlocal prepared
                phase("校验交易日历、限价和停牌")
                prepared = _prepare_validation(root, store, source, token, candidate)
                _claim(store, end, device, cn_now())

            phase("计算 P0 研究特征")
            panel = p0.sync(
                store, source, client, root / "research/p0", target=end, before_publish=prepare
            )
        finally:
            client.close()
    phase("恢复周线研究数据")
    result = restore_research(store, root)
    version = panel["version"]
    if result.get("p0_version") != version or result.get("p0") != end:
        raise ResearchPendingError("云端研究版本已变化")
    key = f"{PREFIX}releases/{version:012d}.json"
    phase("同步周线验证输入")
    if key not in set(store.keys(key)):
        if not token:
            raise ResearchPendingError("等待其他设备发布验证输入，或配置 Tushare")
        if prepared is None:
            _claim(store, end, device, now)
            source = raw.Store(connection=connection)
            prepared = _prepare_validation(root, store, source, token, panel)
        if p0.latest(store) != version:
            raise ResearchPendingError("云端研究版本已变化")
        commit(store, key, encode(dict(prepared, p0_version=version)))
    doc = json.loads(store.get(key))
    if doc["p0_version"] != version:
        raise ValueError("周线验证版本不匹配")
    result["validation_through"] = _activate(root, store, doc, target)
    return result


def catch_up(repo, last, now):
    from _tsp_market_archive.sync_market_archive import calendar_days

    from app.jobs import daily_pipeline, post_close
    from app.plugins.tushare.client import TushareClient

    token = get_api_key()
    if not token or not last or post_close._repo is not repo or not post_close._pipeline_fn:
        return False
    # The normal cron and retry window own today's close until 22:00.
    end = now.date() if now.hour >= 22 else now.date() - timedelta(days=1)
    start = date.fromisoformat(last) + timedelta(days=1)
    if start > end or (now.weekday() < 5 and 9 <= now.hour < 15):
        return False
    client = TushareClient(token)
    try:
        cal = client.query_all(
            "trade_cal",
            {
                "exchange": "SSE",
                "start_date": start.strftime("%Y%m%d"),
                "end_date": end.strftime("%Y%m%d"),
            },
        )
    finally:
        client.close()
    days = calendar_days(cal, start.strftime("%Y%m%d"), end.strftime("%Y%m%d"))
    if not days:
        return False
    if not daily_pipeline._run_tracked(post_close._pipeline_fn, "cloud_close_recovery"):
        raise ResearchPendingError("盘后行情补跑未完成")
    if not check_ready(repo.store.data_dir, date.fromisoformat(days[-1])).ready:
        raise ResearchPendingError("等待行情源补齐最近交易日")
    return True


def verify_desk(root, target, now):
    from app.jobs.daily_pipeline import _get_app_state

    state = _get_app_state()
    mod = getattr(state, "managed_data_checks", {}).get("research.weekly-desk")
    if not mod or not hasattr(mod, "snapshot"):
        if "research.weekly-desk" in getattr(state, "managed_extension_versions", {}):
            raise ResearchPendingError("周线插件未完成初始化")
        return None
    cut = mod.complete_friday(now=now)
    if cut > target + timedelta(days=4 - target.weekday()):
        raise ResearchPendingError("最新完整周行情滞后")
    snap = json.loads(mod.snapshot(root, cut))
    board = mod.swing.read(root, cut)
    if isinstance(board, (str, bytes)):
        board = json.loads(board)
    if (
        not snap["swing"]["ready"]
        or not board["ready"]
        or board["day"] != snap["day"]
        or board["source_id"] != snap["swing"]["source_id"]
        or board["market"]["state"] == "missing"
    ):
        raise ResearchPendingError("周榜或中证全指数据未通过校验")
    return board["day"]
