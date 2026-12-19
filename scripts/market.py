# /// script
# requires-python = ">=3.11"
# dependencies = ["alibabacloud-oss-v2==1.4.2", "polars==1.44.1"]
# ///
"""Publish and restore immutable OSS snapshots of the panel's market Parquet files."""

import argparse
import gzip
import io
import json
import os
import re
import tempfile
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import polars as pl

if __package__:
    from .market_oss import ObjectStore, digest
else:
    from market_oss import ObjectStore, digest

PREFIX = "market-data/v2/"
LOCAL = timezone(timedelta(hours=8))
BLOCK = 8 * 1024**2
COMMITS = "backup/commits/"
DAILY = {
    "kline_daily": "kline_daily_enriched",
    "kline_etf_daily": "kline_etf_enriched",
    "kline_index_daily": "kline_index_enriched",
}
BARS = set(DAILY) | set(DAILY.values())
FIXED = {
    **{
        f"{name}/{name}.parquet": name
        for name in ("instruments", "instruments_etf", "instruments_index")
    },
    **{f"{name}/all.parquet": name for name in ("adj_factor", "adj_factor_etf")},
    **{
        f"financials/{name}/part.parquet": f"financials_{name}"
        for name in ("income", "balance_sheet", "cash_flow", "metrics", "shares")
    },
    "ext_data/ext_gn_ths/part.parquet": "concept",
    "ext_data/ext_hy_ths/part.parquet": "industry",
}
HISTORY = {
    "ext_data/ext_hy_ths/history": "industry_history",
    "ext_data/ext_gn_ths/history": "concept_history",
}
PARTITION = re.compile(r"(.+)/date=(\d{4}-\d{2}-\d{2})/part\.parquet")
SHA = re.compile("[0-9a-f]{64}")


def dataset(path):
    """The same closed set gates publishing and every downloaded path."""
    if path in FIXED:
        return FIXED[path]
    if re.fullmatch(r"cache/fuyao/snapshot_[0-9]{13}\.parquet", path):
        return "realtime"
    m = PARTITION.fullmatch(path)
    if m and m[1] in BARS | HISTORY.keys():
        date.fromisoformat(m[2])
        return HISTORY.get(m[1], m[1])
    raise ValueError(f"不支持的数据路径 {path}")


def group_name(path, month):
    kind = dataset(path)
    layer = "derived" if kind in DAILY.values() else "warehouse"
    base = f"{layer}/{kind}"
    if m := PARTITION.fullmatch(path):
        day = m[2]
        if kind in BARS and day[:7] < month:
            return f"{base}/year={day[:4]}/month={day[5:7]}"
        return f"{base}/date={day}"
    if kind == "realtime":
        return f"{base}/{Path(path).stem}"
    return base


def safe(root, path):
    p = root / path
    if p.resolve() != p:
        raise ValueError(f"拒绝链接 {path}")
    return p


def inventory(root):
    if not root.is_dir() or root.is_symlink():
        raise ValueError("请选择有效的数据目录")
    paths = list(FIXED)
    for folder in sorted(BARS | HISTORY.keys()):
        for p in safe(root, folder).glob("date=*/part.parquet"):
            paths.append(p.relative_to(root).as_posix())
    for p in safe(root, "cache/fuyao").glob("snapshot_*.parquet"):
        paths.append(p.relative_to(root).as_posix())
    result = {}
    for name in sorted(paths):
        dataset(name)
        p = safe(root, name)
        if p.is_file():
            result[name] = digest(p.read_bytes())
    return result


def validate_frame(path, frame):
    kind = dataset(path)
    required = {"symbol"}
    unique = True
    if kind in BARS:
        required.update(("date", "open", "high", "low", "close", "volume", "amount"))
        if kind in DAILY.values():
            required.add("raw_close")
        if "date" not in frame or set(frame["date"]) != {
            date.fromisoformat(PARTITION.fullmatch(path)[2])
        }:
            raise ValueError(f"分区日期错误 {path}")
    elif kind.startswith("financials_"):
        unique = False
        required.add("announce_date")
        if kind != "financials_shares":
            required.add("period_end")
    elif kind.startswith("adj_factor"):
        unique = False
        required.update(("trade_date", "ex_factor"))
    elif kind.startswith("industry"):
        required.add("所属同花顺行业")
    elif kind.startswith("concept"):
        required.add("所属概念")
    elif kind == "realtime":
        required.update(("last_price", "timestamp"))
        stamp = int(Path(path).stem.removeprefix("snapshot_"))
        if "timestamp" not in frame or set(frame["timestamp"]) != {stamp}:
            raise ValueError(f"快照时间不匹配 {path}")
    else:
        required.add("name")
    if frame.is_empty() or not required <= set(frame.columns):
        raise ValueError(f"空表或缺少必要字段 {path}")
    symbols = frame["symbol"]
    if symbols.null_count() or (unique and symbols.n_unique() != len(frame)):
        raise ValueError(f"标的缺失或重复 {path}")


def checked(data, sha):
    if digest(data) != sha:
        raise ValueError(f"SHA-256 不匹配 {sha[:12]}")
    return data


def block_key(sha):
    return f"backup/objects/{sha[:2]}/{sha}.bin"


def query_key(name, sha):
    return f"{name}/{sha}.parquet"


def write_checked(store, key, data):
    store.put(key, data)
    checked(store.get(key), digest(data))


def parquet_parts(frame):
    """Keep even wide financial tables below the per-request transfer budget."""
    buf = io.BytesIO()
    frame.write_parquet(buf, compression="zstd")
    data = buf.getvalue()
    if len(data) <= BLOCK:
        yield data
    elif len(frame) > 1:
        mid = len(frame) // 2
        yield from parquet_parts(frame[:mid])
        yield from parquet_parts(frame[mid:])
    else:
        raise ValueError("单行超出分块上限")


def build_group(store, root, name, paths, hashes, existing):
    raw, frames, files = [], [], {}
    for path in paths:
        data = checked(safe(root, path).read_bytes(), hashes[path])
        frame = pl.read_parquet(io.BytesIO(data))
        validate_frame(path, frame)
        files[path] = dict(sha256=hashes[path], size=len(data), rows=len(frame))
        frames.append(frame)
        raw.append(data)

    def save(key, data):
        if key in existing:
            checked(store.get(key), digest(data))
        else:
            write_checked(store, key, data)

    # Single files serve both use cases. Compacted Parquet cannot reconstruct
    # original byte streams, so keep their length-indexed bytes separately.
    chunks, parquet = [], []
    if len(paths) == 1 and len(raw[0]) <= BLOCK:
        parts = raw
    else:
        blob = b"".join(raw)
        for offset in range(0, len(blob), BLOCK):
            block = blob[offset : offset + BLOCK]
            sha = digest(block)
            save(block_key(sha), block)
            chunks.append(sha)
        parts = parquet_parts(pl.concat(frames, how="diagonal_relaxed"))
    for data in parts:
        sha = digest(data)
        save(query_key(name, sha), data)
        parquet.append(sha)
    return dict(files=files, chunks=chunks, parquet=parquet)


def entries(manifest):
    return {p: f for g in manifest["groups"].values() for p, f in g["files"].items()}


def validate_manifest(m):
    if m["format"] != 2 or not m["groups"]:
        raise ValueError("清单格式错误或为空")
    month = datetime.fromisoformat(m["created"]).astimezone(LOCAL).strftime("%Y-%m")
    seen = set()
    for name, group in m["groups"].items():
        files = group["files"]
        if not files or not group["parquet"] or seen.intersection(files):
            raise ValueError("空分组或重复路径")
        seen.update(files)
        for path, f in files.items():
            if name != group_name(path, month) or f["size"] <= 0 or f["rows"] <= 0:
                raise ValueError(f"分组或文件元数据错误 {path}")
            if not SHA.fullmatch(f["sha256"]):
                raise ValueError("文件摘要错误")
        if not all(SHA.fullmatch(s) for s in group["parquet"] + group["chunks"]):
            raise ValueError("对象摘要错误")
        if group["chunks"]:
            size = sum(f["size"] for f in files.values())
            if len(group["chunks"]) != (size + BLOCK - 1) // BLOCK:
                raise ValueError("分块数错误")
        elif len(files) != 1 or group["parquet"] != [next(iter(files.values()))["sha256"]]:
            raise ValueError("文件引用错误")
    records = entries(m)

    def coverage(prefix):
        return {
            p.split("/")[1]: f["rows"] for p, f in records.items() if p.startswith(prefix + "/")
        }

    for base, derived in DAILY.items():
        if coverage(base) != coverage(derived):
            raise ValueError(f"日 K 与指标分区或行数不一致 {base}")


def commit_key(version):
    return f"{COMMITS}{version:012d}.json"


def versions(store):
    return sorted(
        int(Path(k).stem)
        for k in store.keys(COMMITS)
        if re.fullmatch(COMMITS + r"[0-9]{12}\.json", k)
    )


def load(store, version=None):
    if version is None:
        seq = versions(store)
        if not seq:
            raise ValueError("未找到已发布的面板版本")
        version = seq[-1]
    ref = json.loads(store.get(commit_key(version)))
    sha = ref["sha256"]
    if not SHA.fullmatch(sha):
        raise ValueError("清单摘要错误")
    data = checked(store.get(f"backup/manifests/{sha}.json.gz"), sha)
    m = json.loads(gzip.decompress(data))
    if m["version"] != version or m["created"] != ref["created"]:
        raise ValueError("版本记录错误")
    validate_manifest(m)
    return m


def objects(name, group):
    for sha in group["chunks"]:
        yield block_key(sha), sha
    for sha in group["parquet"]:
        yield query_key(name, sha), sha


def publish(store, root, workers=6, *, base_version=None, source_hashes=None):
    root = Path(os.path.abspath(root))
    now = datetime.now(LOCAL)
    seq = versions(store)
    if base_version is not None and (seq[-1] if seq else 0) != base_version:
        raise ValueError("发布基线已变化")
    previous = load(store, seq[-1]) if seq else {"version": 0, "groups": {}}
    hashes = inventory(root)
    if source_hashes is not None and hashes != source_hashes:
        raise ValueError("发布前本地数据已变化")
    if not hashes or not any(dataset(p) == "kline_daily" for p in hashes):
        raise ValueError("缺少股票日 K，不能作为面板基线")
    if missing := entries(previous).keys() - hashes.keys():
        raise ValueError(f"本地缺少已归档文件 {min(missing)}，拒绝发布")
    groups = defaultdict(list)
    for path in hashes:
        groups[group_name(path, now.strftime("%Y-%m"))].append(path)
    existing = {
        k for folder in ("warehouse/", "derived/", "backup/objects/") for k in store.keys(folder)
    }

    def build(name):
        old = previous["groups"].get(name)
        if old and {p: f["sha256"] for p, f in old["files"].items()} == {
            p: hashes[p] for p in groups[name]
        }:
            if all(k in existing for k, _ in objects(name, old)):
                return old
        return build_group(store, root, name, groups[name], hashes, existing)

    with ThreadPoolExecutor(workers) as pool:
        result = dict(zip(groups, pool.map(build, groups), strict=True))
    if inventory(root) != hashes:
        raise ValueError("发布期间本地数据有变动，请重跑")
    for path, before in entries(previous).items():
        if dataset(path).startswith("financials_"):
            after = result[group_name(path, now.strftime("%Y-%m"))]["files"][path]
            if after["rows"] < before["rows"]:
                raise ValueError(f"财务历史行数减少，请确认已完成全量同步 {path}")
    if result == previous["groups"]:
        return previous
    m = dict(format=2, created=now.isoformat(), version=previous["version"] + 1, groups=result)
    validate_manifest(m)
    data = gzip.compress(json.dumps(m, sort_keys=True, separators=(",", ":")).encode(), mtime=0)
    sha = digest(data)
    write_checked(store, f"backup/manifests/{sha}.json.gz", data)
    # An immutable generation slot acts as compare-and-swap. Concurrent writers
    # targeting the same parent cannot silently supersede one another.
    ref = json.dumps(dict(sha256=sha, created=m["created"])).encode()
    write_checked(store, commit_key(m["version"]), ref)
    return load(store, m["version"])


def selected(m, datasets=None):
    available = {dataset(p) for p in entries(m)}
    if datasets and (unknown := set(datasets) - available):
        raise ValueError("版本中没有数据集 " + ", ".join(sorted(unknown)))
    return {
        name: g
        for name, g in m["groups"].items()
        if not datasets or dataset(next(iter(g["files"]))) in datasets
    }


def query_keys(m, datasets=None):
    return [
        query_key(name, sha)
        for name, g in sorted(selected(m, datasets).items())
        for sha in g["parquet"]
    ]


def expected(groups):
    return {p: f["sha256"] for g in groups.values() for p, f in g["files"].items()}


def verify(m, root, datasets=None):
    wanted = expected(selected(m, datasets))
    actual = inventory(Path(os.path.abspath(root)))
    return sorted(
        p
        for p in wanted.keys() | actual.keys()
        if (not datasets or dataset(p) in datasets) and wanted.get(p) != actual.get(p)
    )


def verify_remote(store, m, datasets=None, workers=6):
    def check(item):
        key, sha = item
        checked(store.get(key), sha)

    with ThreadPoolExecutor(workers) as pool:
        list(
            pool.map(
                check,
                (item for name, g in selected(m, datasets).items() for item in objects(name, g)),
            )
        )


def unpack(store, name, group):
    """Read only objects belonging to a changed group. Never extract archive paths."""
    if group["chunks"]:
        blob = b"".join(checked(store.get(block_key(s)), s) for s in group["chunks"])
    else:
        (sha,) = group["parquet"]
        blob = checked(store.get(query_key(name, sha)), sha)
    offset = 0
    for path, f in sorted(group["files"].items()):
        end = offset + f["size"]
        yield path, checked(blob[offset:end], f["sha256"])
        offset = end
    if offset != len(blob):
        raise ValueError("分组总长度不匹配")


STATE = ".market-versions.json"


def atomic_write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        temp.write(data)
    try:
        os.replace(temp.name, path)
    finally:
        Path(temp.name).unlink(missing_ok=True)


def local_versions(root):
    marker = safe(root, STATE)
    if not marker.exists():
        return {}
    state = json.loads(marker.read_bytes())
    if not isinstance(state, dict) or any(type(n) is not int or n < 1 for n in state.values()):
        raise ValueError("本地版本标记无效")
    return state


def check_update(store, mode, state, m, actual, changed):
    prior = {}
    for path in changed:
        if path not in actual:
            continue
        version = state.get(dataset(path))
        if not version or version > m["version"]:
            raise ValueError(f"本地文件未受管或版本较新，请另选空目录 {path}")
        if mode == "repair" and version == m["version"]:
            continue
        if version not in prior:
            prior[version] = expected(load(store, version)["groups"])
        if prior[version].get(path) != actual[path]:
            raise ValueError(f"本地文件已有独立修改，拒绝覆盖 {path}")


def install(root, stage, changed, actual, state):
    # Offline operation. Leave old bytes outside DATA_DIR for manual recovery.
    backup = None
    applied = []
    try:
        for p in sorted(changed):
            target = safe(root, p)
            target.parent.mkdir(parents=True, exist_ok=True)
            if p in actual:
                if backup is None:
                    backup = Path(
                        tempfile.mkdtemp(prefix=f".{root.name}.previous-", dir=root.parent)
                    )
                    print("已保留替换前的文件", backup, flush=True)
                old = backup / p
                old.parent.mkdir(parents=True, exist_ok=True)
                # Keep the destination readable until its atomic replacement.
                os.link(target, old)
                os.replace(safe(stage, p), target)
                applied.append((target, old))
            else:
                os.link(safe(stage, p), target)
                applied.append((target, None))
        atomic_write(safe(root, STATE), json.dumps(state, sort_keys=True).encode())
    except BaseException:
        for target, old in reversed(applied):
            if old:
                os.replace(old, target)
            else:
                target.unlink(missing_ok=True)
        raise


def check_stage(stage, allowed):
    # The entire directory is renamed during init, including anything ignored
    # by inventory(). Never promote foreign files or links left in staging.
    for child in stage.rglob("*"):
        name = child.relative_to(stage).as_posix()
        if child.is_symlink() or child.resolve() != child:
            raise ValueError(f"暂存目录包含链接 {name}")
        if not child.is_dir() and (not child.is_file() or name not in allowed):
            raise ValueError(f"暂存目录包含未知文件 {name}")


def restore(store, m, root, mode, datasets=None, workers=6):
    validate_manifest(m)
    groups = selected(m, datasets)
    wanted = expected(groups)
    root = Path(os.path.abspath(root))
    if root.is_symlink() or root == root.parent:
        raise ValueError("无效的恢复目录")
    root = root.resolve()
    fresh = mode in ("init", "restore")
    if fresh and root.exists() and any(root.iterdir()):
        raise ValueError("初始化和历史恢复需要新目录或空目录")
    if not fresh and not root.is_dir():
        raise ValueError("请先初始化目录")
    actual = {} if fresh else inventory(root)
    if extra := [
        p for p in actual.keys() - wanted.keys() if not datasets or dataset(p) in datasets
    ]:
        raise ValueError(f"存在清单外的行情文件，请另选空目录 {min(extra)}")
    state = local_versions(root)
    kinds = {dataset(p) for p in wanted}
    if mode == "repair" and any(state.get(k) != m["version"] for k in kinds):
        raise ValueError("修复需要匹配已安装版本，请指定 --version 或先执行 sync")
    changed = {p for p, sha in wanted.items() if actual.get(p) != sha}
    check_update(store, mode, state, m, actual, changed)
    new_state = {**state, **dict.fromkeys(kinds, m["version"])}
    if not changed:
        if state != new_state:
            atomic_write(safe(root, STATE), json.dumps(new_state, sort_keys=True).encode())
        return 0

    # Stable, version-specific staging allows retries without trusting a partial file.
    pending = {p: wanted[p] for p in changed}
    fingerprint = digest(json.dumps(pending, sort_keys=True).encode())
    stage = safe(root.parent, f".{root.name}.market-{fingerprint}")
    stage.mkdir(mode=0o700, parents=True, exist_ok=True)
    check_stage(stage, changed | {STATE})
    staged = inventory(stage)
    needed = {p for p in changed if staged.get(p) != wanted[p]}

    def download(item):
        name, group = item
        if not needed.intersection(group["files"]):
            return
        for p, data in unpack(store, name, group):
            if p in needed:
                validate_frame(p, pl.read_parquet(io.BytesIO(data)))
                atomic_write(safe(stage, p), data)

    with ThreadPoolExecutor(workers) as pool:
        list(pool.map(download, groups.items()))
    if inventory(stage) != pending:
        raise ValueError("暂存校验失败")
    if fresh:
        check_stage(stage, changed | {STATE})
        atomic_write(safe(stage, STATE), json.dumps(new_state, sort_keys=True).encode())
        if root.exists():
            root.rmdir()  # Only succeeds for an empty destination, including on Windows.
        stage.rename(root)
    else:
        if actual != inventory(root) or state != local_versions(root):
            raise ValueError("下载期间本地数据已改变")
        install(root, stage, changed, actual, new_state)
        for path in changed:
            safe(stage, path).unlink(missing_ok=True)
    return len(changed)


def resolve_version(store, version, as_of):
    if as_of is not None:
        for n in reversed(versions(store)):
            published = datetime.fromisoformat(json.loads(store.get(commit_key(n)))["created"])
            if published.astimezone(LOCAL).date() <= as_of:
                return load(store, n)
        raise ValueError("此日期前没有发布记录")
    return load(store, version)


def summary(m):
    files = entries(m)
    print(
        f"版本 {m['version']}  {m['created']}  {len(files)} 个文件  {sum(f['size'] for f in files.values())} B"
    )


def cli():
    parser = argparse.ArgumentParser(description="OSS 行情仓库和面板版本管理（离线运行）")
    actions = parser.add_subparsers(dest="action", required=True)
    for name, help_text in {
        "publish": "从本地 DATA_DIR 增量发布完整版本",
        "versions": "列出已提交版本和北京时间",
        "files": "输出此版分析用 Parquet 的 OSS URI，每行一个",
        "status": "查看各表的文件数、行数、字节数和分区日期范围",
        "init": "恢复最新版本到空目录",
        "restore": "恢复指定版本或部分数据到空目录",
        "sync": "将本地受管数据增量更新到最新版",
        "verify": "核对本地文件，可附加远端全量校验",
        "repair": "修复与已安装版本不一致的本地文件",
    }.items():
        sub = actions.add_parser(name, help=help_text)
        if name in {"publish", "init", "restore", "sync", "verify", "repair"}:
            sub.add_argument("directory", type=Path)
            sub.add_argument("--workers", type=int, choices=range(1, 17), default=6)
        if name not in {"versions", "publish", "init"}:
            sub.add_argument("--datasets", type=str, help="逗号分隔的表名，见 status")
        if name not in {"versions", "publish", "init", "sync"}:
            choose = sub.add_mutually_exclusive_group()
            choose.add_argument("--version", type=int, help="已发布版本号")
            choose.add_argument(
                "--date", type=date.fromisoformat, help="北京时间此日结束前的最后一次发布"
            )
        if name == "verify":
            sub.add_argument("--remote", action="store_true", help="同时下载并校验全部选中对象")
    args = parser.parse_args()
    for var in ("ALI_OSS_BUCKET", "ALI_OSS_REGION", "ALI_OSS_AK", "ALI_OSS_SK"):
        if not os.getenv(var):
            raise ValueError("缺少环境变量 " + var)
    store = ObjectStore(PREFIX)
    if args.action == "publish":
        summary(publish(store, args.directory, args.workers))
        return
    if args.action == "versions":
        for n in versions(store):
            print(n, json.loads(store.get(commit_key(n)))["created"])
        return
    datasets = getattr(args, "datasets", None)
    datasets = {s.strip() for s in datasets.split(",")} if datasets is not None else None
    m = resolve_version(store, getattr(args, "version", None), getattr(args, "date", None))
    if args.action == "files":
        for key in query_keys(m, datasets):
            print(f"oss://{store.bucket}/{PREFIX}{key}")
        return
    summary(m)
    if args.action == "status":
        by_kind = defaultdict(list)
        for group in selected(m, datasets).values():
            for path, f in group["files"].items():
                by_kind[dataset(path)].append((path, f))
        for kind, rows in sorted(by_kind.items()):
            days = sorted(match[2] for p, _ in rows if (match := PARTITION.fullmatch(p)))
            print(
                kind,
                len(rows),
                sum(f["rows"] for _, f in rows),
                sum(f["size"] for _, f in rows),
                f"{days[0]}..{days[-1]}" if days else "-",
            )
    elif args.action == "verify":
        bad = verify(m, args.directory, datasets)
        if bad:
            raise ValueError(f"{len(bad)} 个文件缺失、多余或不一致，首项 {bad[0]}")
        if args.remote:
            verify_remote(store, m, datasets, args.workers)
        print("校验通过")
    else:
        count = restore(store, m, args.directory, args.action, datasets, args.workers)
        print("已写入", count, "个文件")


if __name__ == "__main__":
    try:
        cli()
    except (ValueError, FileNotFoundError, PermissionError) as exc:
        raise SystemExit(str(exc)) from None
    except Exception as exc:
        raise SystemExit(f"操作中断 {type(exc).__name__} {getattr(exc, 'code', '')}") from None
