from __future__ import annotations

import hashlib
import json
import logging
import operator
import re
from collections.abc import Callable, Iterator
from dataclasses import asdict
from datetime import date
from typing import Annotated, Literal, Self

import polars as pl
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.factors.dsl import (
    CROSS_OPERATORS,
    FACTOR_COLUMN,
    GROUP_KEYS,
    OPERATORS,
    CompiledFormula,
    DslError,
    compile_formula,
)
from app.market_time import cn_today
from app.services import market_breadth, regime_builder

from . import calendar, funding

logger = logging.getLogger(__name__)

SYMBOL_PATTERN = r"^\d{6}\.(SH|SZ|BJ)$"
INDEX_PATTERN = r"^[A-Z0-9]{1,16}\.[A-Z]{2,8}$"
ID_PATTERN = r"^[a-zA-Z0-9_-]{1,64}$"
INPUT_PATTERN = r"^[a-z][a-z0-9_]{0,15}$"
MAX_SERIES = 12
MAX_ASSET_READS = 12
MAX_WARMUP = 520
EXTRA_METRICS = {
    "breadth_return_p10": ("下尾涨跌幅 P10", "%", "当日有效成交股票复权涨跌幅的第 10 百分位，线性插值。"),
    "breadth_return_p90": ("上尾涨跌幅 P90", "%", "当日有效成交股票复权涨跌幅的第 90 百分位，线性插值。"),
    "breadth_amount": ("市场成交额", "元", "当日有效成交股票的成交额合计，金额覆盖不完整时缺值。"),
    "breadth_amount_rank120": ("成交额近 120 日分位", "分位", "与此前 120 个交易日的成交额比较，同值计半，满窗才出值。"),
    "breadth_up_count": ("上涨家数", "家", "有效成交样本中复权日收益为正的家数。"),
    "breadth_down_count": ("下跌家数", "家", "有效成交样本中复权日收益为负的家数。"),
    "breadth_flat_count": ("平盘家数", "家", "有效成交样本中复权日收益为零的家数。"),
    "breadth_limit_up_count": ("收盘涨停家数", "家", "有有效涨停判定价的沪深 A 股中收盘达到该价的成交股票数。"),
    "breadth_limit_down_count": ("收盘跌停家数", "家", "有有效跌停判定价的沪深 A 股中收盘达到该价的成交股票数。"),
    "breadth_up_volume": ("上涨组成交量", "手", "有效上涨组成交量合计。"),
    "breadth_down_volume": ("下跌组成交量", "手", "有效下跌组成交量合计。"),
    "breadth_relative_amount": ("相对成交额", "倍", "当日总成交额除以前 20 个交易日总成交额中位数，要求满窗。"),
}
MARKET_FIELDS = frozenset({
    "breadth_up_pct", "breadth_median_return_pct", "breadth_limit_down_pct",
    "breadth_above_ma20_pct", "breadth_trin", "breadth_ad_line",
    "breadth_net_advances_20d", "breadth_net_advances_norm20_pct", "breadth_top20_amount_pct",
}) | EXTRA_METRICS.keys() | funding.FIELD_PACK.keys()
RECOMPUTE_FIELDS = {"breadth_median_return_pct", "breadth_limit_down_pct", *EXTRA_METRICS}
RESERVED_INPUTS = OPERATORS.keys() | GROUP_KEYS.keys() | {"and", "or", "not"}
COMPARE = {"<": operator.lt, "<=": operator.le, ">": operator.gt, ">=": operator.ge,
           "==": operator.eq, "!=": operator.ne}

InputName = Annotated[str, Field(pattern=INPUT_PATTERN)]
Identifier = Annotated[str, Field(pattern=ID_PATTERN)]
Formula = Annotated[str, Field(max_length=400)]
FiniteNumber = Annotated[float, Field(strict=True, allow_inf_nan=False)]


class PreviewLimitError(ValueError):
    pass


class PreviewCancelledError(Exception):
    pass


class Spec(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Source(Spec, frozen=True):
    kind: Literal["market", "index", "stock", "etf", "series"]
    field: str = Field(max_length=64)
    symbol: str | None = Field(None, pattern=INDEX_PATTERN)

    @model_validator(mode="after")
    def check_source(self) -> Self:
        if self.kind == "market":
            valid = self.field in MARKET_FIELDS and self.symbol is None
        elif self.kind == "series":
            valid = re.fullmatch(ID_PATTERN, self.field) is not None and self.symbol is None
        else:
            valid = self.field == "close" and self.symbol is not None
            if valid and self.kind in {"stock", "etf"}:
                valid = re.fullmatch(SYMBOL_PATTERN, self.symbol) is not None
        if not valid:
            raise ValueError("来源、字段或标的组合无效")
        return self


class Clause(Spec):
    label: str = Field(max_length=24)
    left: Formula
    op: Literal["<", "<=", ">", ">=", "==", "!="]
    right: Formula | FiniteNumber


class NamedSeries(Spec):
    id: Identifier
    name: str = Field(min_length=1, max_length=40)
    inputs: dict[InputName, Source] = Field(min_length=1, max_length=6)
    note: str | None = Field(None, max_length=200)

    @field_validator("inputs")
    @classmethod
    def check_inputs(cls, inputs: dict[InputName, Source]) -> dict[InputName, Source]:
        if RESERVED_INPUTS.intersection(inputs):
            raise ValueError("变量名不能与 DSL 保留名称相同")
        return inputs

    @field_validator("name")
    @classmethod
    def check_name(cls, name: str) -> str:
        if not name.strip():
            raise ValueError("曲线名称不能为空")
        return name.strip()


class Line(NamedSeries):
    style: Literal["line"]
    formula: Formula
    unit: str = Field(max_length=8)


class Condition(NamedSeries):
    style: Literal["condition"]
    match: Literal["all", "any"]
    clauses: list[Clause] = Field(min_length=1, max_length=6)


Series = Annotated[Line | Condition, Field(discriminator="style")]


def ordered_series(series: list[Series]) -> list[Series]:
    definitions = {curve.id: curve for curve in series}
    ordered = []
    visited = set()
    pending = set()

    def visit(curve: Series):
        if curve.id in visited:
            return
        if curve.id in pending:
            raise ValueError("指标之间存在循环引用")
        pending.add(curve.id)
        for source in curve.inputs.values():
            if source.kind == "series":
                dependency = definitions.get(source.field)
                if not isinstance(dependency, Line):
                    raise ValueError("只能引用看板内已有的数值指标")
                visit(dependency)
        pending.remove(curve.id)
        visited.add(curve.id)
        ordered.append(curve)

    for curve in series:
        visit(curve)
    return ordered


def source_unit(source: Source, definitions: dict[str, Series]) -> str:
    if source.kind == "series":
        return definitions[source.field].unit
    if source.kind == "index":
        return "点"
    if source.kind in {"stock", "etf"}:
        return "元"
    if source.field in EXTRA_METRICS:
        return EXTRA_METRICS[source.field][1]
    if source.field in funding.FIELD_PACK:
        return funding.PACKS[funding.FIELD_PACK[source.field]].metrics[source.field][1]
    if source.field in {'breadth_ad_line', 'breadth_net_advances_20d'}:
        return '家次'
    if source.field == 'breadth_trin':
        return '倍'
    return next(item.unit for item in market_breadth.METRICS if item.id == source.field)


def published_id(definition):
    payload = definition.model_dump(mode='json', exclude={'id'}, exclude_none=True)
    content = json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(',', ':'))
    return 'pub1_' + hashlib.sha256(content.encode()).hexdigest()[:40]


class Reference(Spec):
    value: FiniteNumber
    label: str


class Panel(Spec):
    id: Identifier
    title: str
    size: Literal["main", "aux"]
    axis: Literal["raw", "base100"]
    series: list[Identifier] = Field(min_length=1, max_length=6)
    references: list[Reference] = Field(max_length=3)


class Preview(Spec):
    days: Literal[60, 120, 250, 500] = 120
    start: date | None = None
    end: date | None = None
    series: list[Series] = Field(max_length=MAX_SERIES)

    @model_validator(mode="after")
    def check_preview(self) -> Self:
        if self.start and self.end and self.start > self.end:
            raise ValueError("开始日期不能晚于结束日期")
        if len({item.id for item in self.series}) != len(self.series):
            raise ValueError("曲线 ID 重复")
        ordered_series(self.series)
        definitions = {curve.id: curve for curve in self.series}
        for curve in self.series:
            if curve.id.startswith('pub1_') and (published_id(curve) != curve.id or any(
                    source.kind == 'series' and not source.field.startswith('pub1_') for source in curve.inputs.values())):
                raise ValueError('固定版本内容已变更，请先复制为草稿')
            if isinstance(curve, Line) and curve.unit == "倍":
                pair = re.fullmatch(r"\s*([a-z]\w*)\s*/\s*([a-z]\w*)\s*", curve.formula)
                if pair and {pair[1], pair[2]} <= curve.inputs.keys() and source_unit(curve.inputs[pair[1]], definitions) != source_unit(curve.inputs[pair[2]], definitions):
                    raise ValueError("不同单位的比值不能标为倍数")
        return self


class Study(Spec):
    condition: Identifier
    symbol: str = Field(pattern=INDEX_PATTERN)
    horizon: int = Field(ge=1, le=120)


class View(Preview):
    panels: list[Panel] = Field(max_length=6)
    studies: list[Study] = Field(default_factory=list, max_length=12)

    @model_validator(mode="after")
    def check_panels(self) -> Self:
        if len({panel.id for panel in self.panels}) != len(self.panels):
            raise ValueError("图 ID 重复")
        memberships = [series_id for panel in self.panels for series_id in panel.series]
        series_by_id = {item.id: item for item in self.series}
        if any(not isinstance(series_by_id.get(study.condition), Condition) for study in self.studies):
            raise ValueError("历史研究需要有效条件")
        if set(memberships) - set(series_by_id) or any(len(set(panel.series)) != len(panel.series) for panel in self.panels):
            raise ValueError("图内存在重复或无效的指标引用")
        for panel in self.panels:
            curves = [series_by_id[series_id] for series_id in panel.series]
            units = {curve.unit for curve in curves if isinstance(curve, Line)}
            if sum(isinstance(curve, Condition) for curve in curves) > 2:
                raise ValueError("每张图最多放 2 条条件曲线")
            if panel.axis == "raw" and len(units) > 1:
                raise ValueError("同图数值曲线单位必须一致")
        return self


class CheckRequest(Spec):
    inputs: list[InputName] = Field(max_length=6)
    formulas: list[Formula] = Field(min_length=1, max_length=12)

    @field_validator("inputs")
    @classmethod
    def unique_inputs(cls, inputs: list[InputName]) -> list[InputName]:
        if len(set(inputs)) != len(inputs) or RESERVED_INPUTS.intersection(inputs):
            raise ValueError("变量名不能重复或与 DSL 保留名称相同")
        return inputs


def _compile(text: str, inputs: frozenset[str], partition_by: str | None = None) -> CompiledFormula:
    try:
        compiled = compile_formula(text, input_columns=inputs, partition_by=partition_by)
    except OverflowError:
        return CompiledFormula(ok=False, errors=[DslError("E004", "数值字面量过大")])
    if compiled.cross_sectional and not any(error.code == "E009" for error in compiled.errors):
        compiled.errors.append(DslError("E009", "单序列不支持截面运算"))
        compiled.ok = False
    return compiled


def _formula_error(error: DslError, text: str) -> dict:
    offset = error.offset
    name = error.detail.get("name") if error.code == "E001" else None
    if name and (token := re.search(rf"\b{re.escape(name)}\b", text)):
        offset = token.start()
    return {"code": error.code, "message": error.message, "offset": offset}


def check(spec: CheckRequest) -> dict:
    results = []
    for text in spec.formulas:
        compiled = _compile(text, frozenset(spec.inputs))
        errors = [_formula_error(error, text) for error in compiled.errors]
        if compiled.ok and compiled.warmup_bars > MAX_WARMUP:
            errors.append({"code": "E007", "message": "预热超过 520 个交易日", "offset": 0})
        results.append({"ok": not errors, "errors": errors, "warmup_bars": compiled.warmup_bars})
    return {"formulas": results}


def catalog(repo) -> dict:
    units = {"breadth_ad_line": "家次", "breadth_net_advances_20d": "家次", "breadth_trin": "倍"}
    metrics = [{**asdict(item), "unit": units.get(item.id, item.unit)}
               for item in market_breadth.METRICS if item.id in MARKET_FIELDS - {"breadth_ad_line", "breadth_trin", "breadth_net_advances_20d"}]
    metrics.extend({"id": key, "label": label, "unit": unit, "description": description, "op": None}
                   for key, (label, unit, description) in EXTRA_METRICS.items())
    for metric in metrics:
        measure = {"家": "count", "元": "flow", "手": "flow", "倍": "multiple"}.get(metric["unit"], "ratio")
        if metric["id"] in {"breadth_return_p10", "breadth_return_p90", "breadth_median_return_pct"}:
            measure = "return"
        metric.update(scope="沪深 A 股含 ST", frequency="daily", definition_version=1, measure_kind=measure)
    metrics.extend(funding.catalog(repo.store.data_dir))
    indices = regime_builder.index_observation_choices(repo)["indices"]
    functions = [{"name": name, "parameters": [*"xyz"[:count], *constants]}
                 for name, (count, constants) in OPERATORS.items() if name not in CROSS_OPERATORS]
    return {"metrics": metrics, "indices": indices, "functions": functions}


def _align(frame: pl.DataFrame, field: str, axis: pl.DataFrame) -> pl.Series:
    if frame.is_empty() or field not in frame.columns:
        return pl.Series("value", [None] * axis.height, dtype=pl.Float64)
    raw = frame.select(pl.col("date").cast(pl.Date), pl.col(field).cast(pl.Float64).alias("value"))
    if raw["date"].n_unique() != raw.height:
        raise ValueError("来源返回重复交易日")
    return axis.join(raw, on="date", how="left", maintain_order="left").select(
        pl.when(pl.col("value").is_finite()).then(pl.col("value")).alias("value"),
    ).to_series()


def _formulas(curve: Series) -> Iterator[tuple[str, str, str]]:
    if isinstance(curve, Line):
        yield "formula", "公式", curve.formula
        return
    for index, clause in enumerate(curve.clauses):
        yield f"clauses.{index}.left", f"子条件 {index + 1} 左侧", clause.left
        if isinstance(clause.right, str):
            yield f"clauses.{index}.right", f"子条件 {index + 1} 右侧", clause.right


def _evaluate(frame: pl.DataFrame, compiled: CompiledFormula) -> pl.Series:
    result = compiled.frame_transform(frame)
    if result is None:
        raise ValueError("计算缺少输入")
    value = pl.col(FACTOR_COLUMN).cast(pl.Float64)
    return result.select(pl.when(value.is_finite()).then(value)).to_series()


def _evaluate_condition(
    frame: pl.DataFrame, curve: Condition, compiled: dict[str, CompiledFormula], window: slice,
) -> tuple[list, list[dict]]:
    comparisons = {}
    details = []
    for index, clause in enumerate(curve.clauses):
        left = _evaluate(frame, compiled[f"clauses.{index}.left"])
        right = (_evaluate(frame, compiled[f"clauses.{index}.right"])
                 if isinstance(clause.right, str) else clause.right)
        comparison = COMPARE[clause.op](left, right)
        comparisons[str(index)] = comparison
        details.append({"left": left[window].to_list(),
                        "right": right[window].to_list() if isinstance(right, pl.Series) else right,
                        "result": comparison[window].cast(pl.Int8).to_list()})
    combine = pl.all_horizontal if curve.match == "all" else pl.any_horizontal
    values = pl.DataFrame(comparisons).select(combine(pl.all()).cast(pl.Int8)).to_series()
    return values[window].to_list(), details


def preview(repo, spec: Preview, *, cancelled: Callable[[], bool] | None = None) -> dict:
    def checkpoint() -> None:
        if cancelled is not None and cancelled():
            raise PreviewCancelledError

    end = spec.end or cn_today()
    if spec.start and not 0 <= (end - spec.start).days <= 1826:
        raise PreviewLimitError("开始日期不能晚于结束日，且跨度不能超过五年")
    sources = {source for curve in spec.series for source in curve.inputs.values()}
    if sum(source.kind not in {"market", "series"} for source in sources) > MAX_ASSET_READS:
        raise PreviewLimitError("独立标的读数超过 12 份，请减少标的")

    plans: dict[str, dict[str, CompiledFormula]] = {}
    results: dict[str, dict] = {}
    warmup = 0
    ordered = ordered_series(spec.series)
    for curve in ordered:
        checkpoint()
        partition = "_segment" if any(source.field == "breadth_ad_line" for source in curve.inputs.values()) else None
        inputs = frozenset(curve.inputs)
        compiled = {}
        errors = []
        for where, label, text in _formulas(curve):
            formula = _compile(text, inputs, partition)
            if formula.ok:
                if formula.warmup_bars > MAX_WARMUP:
                    raise PreviewLimitError("预热超过 520 个交易日")
                compiled[where] = formula
            else:
                for error in formula.errors:
                    issue = _formula_error(error, text)
                    errors.append({**issue, "where": where, "message": f"{label}：{issue['message']}"})
        if errors:
            results[curve.id] = {"id": curve.id, "status": "error", "values": [], "errors": errors}
            continue
        curve_warmup = max(formula.warmup_bars for formula in compiled.values())
        curve_warmup += max((results[source.field].get("warmup_bars", 0) for source in curve.inputs.values()
                             if source.kind == "series"), default=0)
        if curve_warmup > MAX_WARMUP:
            raise PreviewLimitError("组合指标预热超过 520 个交易日")
        warmup = max(warmup, curve_warmup)
        plans[curve.id] = compiled
        results[curve.id] = {"id": curve.id, "status": "empty", "values": [], "warmup_bars": curve_warmup}

    if not plans:
        return {"dates": [], "series": list(results.values())}
    checkpoint()
    data_dir = repo.store.data_dir
    history = regime_builder.load_regime_history(data_dir)
    checkpoint()
    market_dates = market_breadth.market_trading_dates(data_dir)
    historical_dates = history["date"].drop_nulls().to_list() if "date" in history.columns else []
    sessions, _ = calendar.merged(data_dir, set(market_dates).union(historical_dates), end)
    sessions = [day for day in sessions if day <= cn_today()]
    visible = [day for day in sessions if day <= end and (spec.start is None or day >= spec.start)]
    visible = visible[-spec.days:] if spec.start is None else visible
    if not visible:
        return {"dates": [], "series": list(results.values())}
    if len(visible) > 1300:
        raise PreviewLimitError("交易日数量超过 1300 天")
    earlier = [day for day in sessions if day < visible[0]]
    dates = earlier[-warmup:] + visible
    axis = pl.DataFrame({"date": dates})
    window = slice(len(dates) - len(visible), len(dates))
    confirmed = (history.filter(pl.col("breadth_sample_count").is_not_null())
                 if "breadth_sample_count" in history.columns else pl.DataFrame())
    recent = (confirmed.filter(pl.col("date").is_between(visible[0], visible[-1])).sort("date")
              if not confirmed.is_empty() else confirmed)
    reads: dict[Source, pl.Series | None] = {}
    packs = {}

    def read(source: Source) -> pl.Series | None:
        checkpoint()
        if source not in reads:
            try:
                pack = funding.FIELD_PACK.get(source.field) if source.kind == "market" else None
                if pack:
                    if pack not in packs:
                        packs[pack] = funding.history(data_dir, pack, sessions)
                    frame = packs[pack]
                else:
                    frame = (confirmed if source.kind == "market" else
                             repo.get_daily_asset(source.kind, source.symbol, dates[0], dates[-1], ["date", "close"]))
                reads[source] = _align(frame, source.field, axis)
            except (RuntimeError, OSError, ValueError, pl.exceptions.PolarsError):
                logger.warning("观测序列读取失败: %s", source.kind, exc_info=True)
                reads[source] = None
        checkpoint()
        return reads[source]

    segment = None
    computed: dict[str, pl.Series] = {}
    underlying_packs: dict[str, set[str]] = {}
    for curve in ordered:
        checkpoint()
        if curve.id not in plans:
            continue
        result = results[curve.id]
        pack_ids = {funding.FIELD_PACK[source.field] for source in curve.inputs.values() if source.kind == 'market' and source.field in funding.FIELD_PACK}
        for source in curve.inputs.values():
            if source.kind == 'series':
                pack_ids.update(underlying_packs.get(source.field, ()))
        underlying_packs[curve.id] = pack_ids
        if pack_ids:
            result['time_basis'] = '、'.join(funding.PACKS[key].title for key in sorted(pack_ids)) + '：来源日的下一交易日展示，按现存历史重算。滞后或滚动公式不代表单一来源日。'
        columns = {name: computed.get(source.field) if source.kind == "series" else read(source)
                   for name, source in curve.inputs.items()}
        if pack_ids:
            providers = sorted({provider for pack in pack_ids if pack in packs and 'provider' in packs[pack].columns for provider in packs[pack]['provider'].drop_nulls().unique()})
            if providers:
                result['time_basis'] += ' 快照来源：' + '、'.join(providers)
        if any(value is None for value in columns.values()):
            result.update(status="error", message="来源暂时无法读取")
            continue
        try:
            frame = pl.DataFrame(columns)
            if any(source.field == "breadth_ad_line" for source in curve.inputs.values()):
                if segment is None:
                    segment = _align(confirmed, "breadth_segment_start", axis).fill_null(0).cum_sum().alias("_segment")
                frame = frame.with_columns(segment)
            compiled = plans[curve.id]
            if isinstance(curve, Line):
                computed[curve.id] = _evaluate(frame, compiled["formula"])
                values = computed[curve.id][window].to_list()
                rank = re.fullmatch(r"100 \* \(ts_rank\(([a-z][a-z0-9_]*), (\d+)\) - 1\) / (\d+)", curve.formula)
                if rank and int(rank[2]) == int(rank[3]) + 1:
                    period = int(rank[3])
                    valid = frame[rank[1]].is_not_null().cast(pl.Int32).shift(1).fill_null(0)
                    result.update(history_window=period, history_count=valid.rolling_sum(period, min_samples=1)[window].to_list())
                reference = next(iter(curve.inputs.values()))
                if reference.kind == "market" and reference.field in funding.FIELD_PACK and len(curve.inputs) == 1:
                    saved = packs.get(funding.FIELD_PACK[reference.field])
                    if curve.formula.strip() in curve.inputs and saved is not None and not saved.is_empty():
                        aligned = axis.join(saved, on="date", how="left", maintain_order="left")[window]
                        result['source_dates'] = aligned['source_date'].to_list()
                        coverage = funding.PACKS[funding.FIELD_PACK[reference.field]].coverage.get(reference.field)
                        if coverage:
                            numerator, denominator, unit = coverage
                            result.update(samples=aligned[numerator].to_list(), eligible_samples=aligned[denominator].to_list(), sample_unit=unit)
                elif reference.kind == "market" and len(curve.inputs) == 1:
                    denominator = {"breadth_limit_down_pct": "breadth_limit_down_sample_count",
                                   "breadth_above_ma20_pct": "breadth_ma_sample_count"}.get(reference.field, "breadth_sample_count")
                    if reference.field not in {"breadth_amount", "breadth_relative_amount", "breadth_top20_amount_pct", "breadth_amount_rank120", "breadth_limit_up_count", "breadth_limit_down_count"}:
                        result["samples"] = _align(confirmed, denominator, axis)[window].to_list()
                    if curve.formula.strip() in curve.inputs:
                        counts = {"breadth_up_pct": ["up", "flat", "down"], "breadth_limit_down_pct": ["limit_down"]}.get(reference.field, [])
                        if counts:
                            result["counts"] = {key: _align(confirmed, f"breadth_{key}_count", axis)[window].to_list() for key in counts}
            else:
                values, details = _evaluate_condition(frame, curve, compiled, window)
                result["clauses"] = details
            result.update(values=values, status="ok" if any(value is not None for value in values) else "empty")
            fields = {source.field for source in curve.inputs.values()} & RECOMPUTE_FIELDS
            if not recent.is_empty() and any(field not in recent.columns or recent[field].null_count() for field in fields):
                result["needs_recompute"] = True
                if result["status"] == "empty":
                    result["message"] = "此区间历史尚无读数，可以用可用日线补算"
        except (RuntimeError, ValueError, pl.exceptions.PolarsError):
            logger.warning("观测序列计算失败", exc_info=True)
            result.update(status="error", message="曲线暂时无法计算")
    checkpoint()
    output = {"dates": visible, "series": [results[curve.id] for curve in spec.series]}
    if not recent.is_empty():
        latest = recent.row(-1, named=True)
        output["market_confirmation"] = {"date": latest["date"], "samples": latest["breadth_sample_count"],
                                         "limit_down_samples": latest.get("breadth_limit_down_sample_count")}
        if "breadth_segment_start" in recent.columns:
            output["market_segment_starts"] = recent.filter(pl.col("breadth_segment_start"))["date"].to_list()
    return output
