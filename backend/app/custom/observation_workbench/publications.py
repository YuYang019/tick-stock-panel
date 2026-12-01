import json
import re
from pathlib import Path
from threading import Lock

from pydantic import Field, model_validator

from app.services.fs_utils import atomic_write_text

from . import service

_lock = Lock()


class Published(service.Spec):
    root: service.Identifier
    series: list[service.Series] = Field(min_length=1, max_length=12)

    @model_validator(mode='after')
    def valid_root(self):
        definitions = {item.id: item for item in self.series}
        if self.root not in definitions or len(definitions) != len(self.series):
            raise ValueError('发布根指标不存在')
        service.Preview(series=self.series)
        return self


def _path(root: Path) -> Path:
    return root / 'user_data' / 'observation_publications.json'


def list_publications(root: Path) -> list[dict]:
    path = _path(root)
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
    except FileNotFoundError:
        return []
    return validate_library(data)


def validate_library(data):
    if not isinstance(data, list) or len(data) > 128:
        raise ValueError('共享指标库格式无效')
    versions = set()
    for item in data:
        stored = Published.model_validate(item)
        if stored.root in versions or freeze(stored) != item:
            raise ValueError('共享指标版本校验失败')
        versions.add(stored.root)
    return data


def _check_unit(curve, definitions):
    if not isinstance(curve, service.Line):
        raise ValueError('当前支持发布数值指标')
    formula = curve.formula.strip()
    if match := re.fullmatch(r'([a-z]\w*)\s*/\s*([a-z]\w*)', formula):
        left, right = match.groups()
        if left == right or set(curve.inputs) != {left, right}:
            raise ValueError('比值需要两个不同的输入')
        first, second = curve.inputs[left], curve.inputs[right]
        if first.kind != second.kind or first.kind not in {'index', 'stock', 'etf'} or first == second or curve.unit != '倍':
            raise ValueError('可复用的价格比值要求两个不同的同类证券，单位为倍')
        return 0
    if formula in curve.inputs:
        unit = service.source_unit(curve.inputs[formula], definitions)
        warmup = 0
    elif match := re.fullmatch(r'ts_(mean|delta|zscore)\s*\(\s*([a-z]\w*)\s*,\s*([1-9]\d{0,2})\s*\)', formula):
        operation, name, window = match.groups()
        warmup = int(window)
        if name not in curve.inputs or not 2 <= warmup <= 512:
            raise ValueError('指标变量或窗口无效')
        unit = service.source_unit(curve.inputs[name], definitions)
        if operation == 'zscore':
            unit = 'Z'
        elif operation == 'delta' and unit == '%':
            unit = '百分点'
    else:
        raise ValueError('当前可核对单位的发布算法为原值、均线、差值和 Z 分数')
    if curve.unit != unit or len(curve.inputs) != 1:
        raise ValueError('指标单位或输入与算法不符')
    return warmup


def freeze(body):
    definitions = {item.id: item for item in body.series}
    needed = set()

    def visit(identifier):
        if identifier not in needed:
            needed.add(identifier)
            for source in definitions[identifier].inputs.values():
                if source.kind == 'series':
                    visit(source.field)

    visit(body.root)
    frozen, warmups = {}, {}
    for item in service.ordered_series(body.series):
        if item.id not in needed:
            continue
        warmups[item.id] = _check_unit(item, definitions) + max((warmups[source.field] for source in item.inputs.values() if source.kind == 'series'), default=0)
        if warmups[item.id] > service.MAX_WARMUP:
            raise ValueError('组合预热超过 520 个交易日')
        inputs = {name: source.model_copy(update={'field': frozen[source.field].id}) if source.kind == 'series' else source
                  for name, source in item.inputs.items()}
        bound = item.model_copy(update={'inputs': inputs})
        frozen[item.id] = bound.model_copy(update={'id': service.published_id(bound)})
    unique = {item.id: item.model_dump(mode='json', exclude_none=True) for item in frozen.values()}
    return {'root': frozen[body.root].id, 'series': list(unique.values())}


def publish(root: Path, body: Published) -> dict:
    item = freeze(body)
    with _lock:
        items = list_publications(root)
        if not any(existing['root'] == item['root'] for existing in items):
            if len(items) >= 128:
                raise ValueError('共享指标库已达 128 个版本')
            path = _path(root)
            path.parent.mkdir(parents=True, exist_ok=True)
            atomic_write_text(path, json.dumps([*items, item], ensure_ascii=False, separators=(',', ':')) + '\n')
    return item


def restore(path, payload, *, allow_overwrite):
    incoming = validate_library(json.loads(payload))
    with _lock:
        if path.exists() and not allow_overwrite:
            return False
        existing = validate_library(json.loads(path.read_bytes())) if path.exists() else []
        combined = {item['root']: item for item in [*existing, *incoming]}
        merged = validate_library(list(combined.values()))
        path.parent.mkdir(parents=True, exist_ok=True)
        atomic_write_text(path, json.dumps(merged, ensure_ascii=False))
    return True
