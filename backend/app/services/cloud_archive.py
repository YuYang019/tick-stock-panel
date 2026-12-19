"""Reconcile individual market files against the device's last accepted release."""

import gzip
import importlib.util
import json
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path


def _scripts():
    # Resolve our own scripts, never a similarly named package on sys.path.
    backend = Path(__file__).resolve().parents[2]
    folder = backend / 'cloud_scripts'
    if not folder.is_dir():
        folder = backend.parent / 'scripts'
    spec = importlib.util.spec_from_file_location(
        '_tsp_market_archive', folder / 'market.py', submodule_search_locations=[str(folder)]
    )
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


market = _scripts() if (Path(__file__).resolve().parents[2] / 'cloud_scripts/market.py').is_file() or (Path(__file__).resolve().parents[3] / 'scripts/market.py').is_file() else None


def encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()


def read(path, default):
    return json.loads(path.read_bytes()) if path.is_file() else default


def write(path, value):
    market.atomic_write(path, encode(value))


def latest(store, prefix):
    return max((int(k[-17:-5]) for k in store.keys(prefix)
                if re.fullmatch(re.escape(prefix) + r'\d{12}\.json', k)), default=0)


def commit(store, key, data):
    store.put(key, data)
    if store.get(key) != data:
        raise ValueError('版本竞争，重新合并')


def dates(manifest):
    result = {}
    for name in market.entries(manifest):
        match = market.PARTITION.fullmatch(name)
        if match and match[1] in market.DAILY:
            result[match[1]] = max(result.get(match[1], ''), match[2])
    return result


def reconcile_market(store, root, *, allow_publish=True, workers=4):
    seq = market.versions(store)
    head = market.load(store, seq[-1]) if seq else {'groups': {}, 'version': 0}
    version = head['version']
    remote = market.expected(head['groups'])
    root = root.resolve()
    original = market.inventory(root)
    markers = market.local_versions(root)
    bases = {version: remote}
    for n in set(markers.values()) - {version}:
        if n > version:
            raise ValueError('云端版本落后于本机')
        bases[n] = market.expected(market.load(store, n)['groups'])
    pulls = set()
    for name, sha in remote.items():
        local = original.get(name)
        if local == sha:
            continue
        ancestor = bases.get(markers.get(market.dataset(name)), {}).get(name)
        if local is None or local == ancestor:
            pulls.add(name)
        elif sha != ancestor:
            raise ValueError('同一行情分区存在独立修改')
    if pulls:
        # The stable stage survives interrupted downloads. Only promote verified files.
        stage = root / '.cloud-sync' / 'downloads' / market.digest(encode(remote))
        stage.mkdir(parents=True, exist_ok=True)
        if stage.resolve() != stage:
            raise ValueError('下载目录异常')

        def fetch(item):
            name, group = item
            needed = pulls.intersection(group['files'])
            if not needed:
                return
            for path in needed.copy():
                p = market.safe(stage, path)
                if p.is_file() and market.digest(p.read_bytes()) == remote[path]:
                    needed.remove(path)
            if needed:
                for path, payload in market.unpack(store, name, group):
                    if path in needed:
                        market.atomic_write(market.safe(stage, path), payload)

        with ThreadPoolExecutor(workers) as pool:
            list(pool.map(fetch, head['groups'].items()))
        for name in pulls:
            p = market.safe(stage, name)
            market.checked(p.read_bytes(), remote[name])
            market.validate_frame(name, market.pl.read_parquet(p))
        if original != market.inventory(root) or markers != market.local_versions(root):
            raise ValueError('下载时行情已变更')
        # Pulled files now match the head; retain all independent local edits.
        market.install(root, stage, pulls, original, {market.dataset(p): version for p in remote})
        for name in pulls:
            market.safe(stage, name).unlink(missing_ok=True)
    combined = {**original, **{p: remote[p] for p in pulls}}
    if combined != remote:
        if not allow_publish:
            raise ValueError('本机仍有未完成的行情任务')
        head = market.publish(store, root, workers, base_version=version, source_hashes=combined)
    if head['version']:
        write(market.safe(root, market.STATE), {market.dataset(p): head['version'] for p in combined})
    return head, len(pulls)


def restore_research(store, root):
    prefix = 'p0/v1/commits/'
    version = latest(store, prefix)
    if not version:
        return {}
    ref = json.loads(store.get(f'{prefix}{version:012d}.json'))
    sha = ref['sha256']
    if not market.SHA.fullmatch(sha):
        raise ValueError('研究清单不合法')
    data = market.checked(store.get(f'p0/v1/manifests/{sha}.json.gz'), sha)
    doc = json.loads(gzip.decompress(data))
    dest = root.resolve() / 'research/p0'
    if dest.resolve() != dest or doc['version'] != version or not doc['files']:
        raise ValueError('研究数据目录或版本异常')
    current = market.safe(dest, 'current.json')
    old = read(current, {})
    if old and old != doc and old['version'] >= version:
        raise ValueError('本机研究版本不同')

    def fetch(r):
        h, key = r['sha256'], r['key']
        if not market.SHA.fullmatch(h) or not (
            key == f'p0/v1/objects/{h}.parquet' or
            re.fullmatch(r'v1/tushare/\w+/\w+/\w+/[\w-]+-' + h[:16] + r'\.parquet', key)
        ):
            raise ValueError('研究数据路径异常')
        path = market.safe(dest, f'objects/{h}.parquet')
        if not path.exists():
            market.atomic_write(path, market.checked(store.get(key), h))
        market.checked(path.read_bytes(), h)

    with ThreadPoolExecutor(4) as pool:
        list(pool.map(fetch, {r['sha256']: r for r in doc['files'].values()}.values()))
    if old != doc:
        if read(current, {}) != old:
            raise ValueError('研究数据正在刷新')
        write(current, doc)
    return {'p0': doc['end'], 'p0_version': version}
