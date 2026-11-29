import json
import logging
import sqlite3
from contextlib import closing, contextmanager
from datetime import date, datetime, timedelta
from functools import lru_cache
from pathlib import Path
from time import monotonic

import polars as pl

from app.data_providers import observation
from app.data_providers.base import ProviderNoDataError, ProviderRequestError
from app.data_providers.custom import loader
from app.market_time import cn_now
from app.services import market_breadth, preferences
from app.services.heavy_job_limiter import HeavyJobLimitTimeoutError, shared_heavy_job_limiter
from app.services.shared_work import WorkBusyError

from . import calendar, crowding, disclosures, funding, routing

logger = logging.getLogger(__name__)
FUND = 'active-sample-v1'
JOB = 'official.observation-workbench.check'
WINDOW = 60


class SourceConflictError(ValueError):
    pass


def _db(root):
    return routing.database(root)


@contextmanager
def _connection(root):
    path = _db(root)
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(path, timeout=2)) as db, db:
        db.execute('BEGIN IMMEDIATE')
        db.execute('CREATE TABLE IF NOT EXISTS subscriptions (key TEXT PRIMARY KEY, provider TEXT NOT NULL)')
        db.execute('CREATE TABLE IF NOT EXISTS runs (id INTEGER PRIMARY KEY, key TEXT, provider TEXT, started TEXT, finished TEXT, trigger TEXT, outcome TEXT, message TEXT, due TEXT)')
        db.execute('CREATE TABLE IF NOT EXISTS run_details (id INTEGER PRIMARY KEY, facts TEXT NOT NULL)')
        yield db


@contextmanager
def _writer(root):
    path = _db(root).with_name('writer.sqlite')
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(path, timeout=0)) as db:
        try:
            db.execute('BEGIN IMMEDIATE')
        except sqlite3.OperationalError as exc:
            raise BlockingIOError('已有观测数据任务在运行，请稍后检查') from exc
        yield


def _state(root):
    if not _db(root).exists():
        return {}, []
    with closing(sqlite3.connect(f'{_db(root).as_uri()}?mode=ro', uri=True)) as db:
        db.row_factory = sqlite3.Row
        if not db.execute("SELECT 1 FROM sqlite_master WHERE name='subscriptions'").fetchone():
            return {}, []
        subs = dict(db.execute('SELECT key, provider FROM subscriptions'))
        has_details = db.execute("SELECT 1 FROM sqlite_master WHERE name='run_details'").fetchone()
        details = dict(db.execute('SELECT id, facts FROM run_details')) if has_details else {}
        return subs, [{**dict(row), **json.loads(details.get(row['id'], '{}'))}
                      for row in db.execute('SELECT * FROM runs ORDER BY id DESC LIMIT 1000')]


def _backoffs(history, now):
    result = {}
    for run in history:
        if run['outcome'] == 'rate_limit' and run['due']:
            due = datetime.fromisoformat(run['due'])
            if due > now and due > result.get(run['provider'], now):
                result[run['provider']] = due
    return result


def _sources(key):
    if key == FUND:
        return disclosures.sources()
    if key not in funding.PACKS:
        raise ValueError('未知观测数据集')
    return funding.sources(key)


def _legacy_owner(root, key, candidates):
    if key == FUND:
        archive = Path(root) / 'observation_disclosures' / 'v1'
        directories = {entry for entry in archive.glob('*') if entry.is_dir()}
        if not directories:
            return None
        matched = {name for name in candidates if name and disclosures.directory(root, name) in directories}
        if len(matched) == 1 and len(directories) == 1:
            return matched.pop()
        raise SourceConflictError('已有季报来源无法唯一确认，请核查历史来源')
    path = routing.file(root, key, None, None)
    if not path.exists():
        return None
    owners = _inspect(path, (path.stat().st_mtime_ns, path.stat().st_size), funding.PACKS[key].columns)[2]
    if len(owners) != 1 or not owners[0]:
        raise SourceConflictError('已有快照来源不明确，请核查历史来源')
    return owners[0]


def capability(key):
    return observation.FUND if key == FUND else observation.DAILY


def migrate(root):
    if not _db(root).exists() and not (Path(root) / 'observation_daily').exists() and not (Path(root) / 'observation_disclosures').exists():
        return
    with preferences.mutation(), _connection(root) as db:
        columns = {row[1] for row in db.execute('PRAGMA table_info(dataset_routes)')}
        targets = dict(db.execute('SELECT key,target FROM dataset_routes')) if 'target' in columns else {}
        subscriptions = dict(db.execute('SELECT key,provider FROM subscriptions'))
        prefs = preferences.load()
        changes = {}
        for group, keys in ((observation.DAILY, funding.PACKS), (observation.FUND, [FUND])):
            field = observation.FIELDS[group]
            if field in prefs:
                continue
            choices = set()
            for key in keys:
                if key in targets:
                    choices.add(targets[key])
                    continue
                previous = subscriptions.get(key)
                try:
                    owner = _legacy_owner(root, key, [*_sources(key), previous])
                except (ValueError, OSError, pl.exceptions.PolarsError):
                    choices.add('')
                    continue
                choices.update(value for value in (owner, previous) if value)
                if owner and not columns:
                    routing.store(db, key, owner, owner)
            if choices:
                changes[field] = choices.pop() if len(choices) == 1 else ''
        if changes:
            preferences.save(changes)
        if 'target' in columns:
            db.execute('ALTER TABLE dataset_routes DROP COLUMN target')
            db.execute('ALTER TABLE dataset_routes DROP COLUMN revision')
        db.execute("UPDATE subscriptions SET provider='' WHERE provider!=''")


def resolve(root, key, *, saved=None, sources=None, previous=None):
    target, revision = preferences.observation_route(capability(key))
    route = (routing.routes(root) if saved is None else saved).get(key)
    if route:
        return routing.Route(target, route.active, route.legacy, revision)
    sources = _sources(key) if sources is None else sources
    previous = _state(root)[0].get(key) if previous is None else previous
    legacy = _legacy_owner(root, key, [*sources, previous])
    if legacy and previous and legacy != previous:
        raise SourceConflictError('订阅与快照来源冲突，请核查历史来源')
    return routing.Route(target, legacy, legacy, revision)


def subscriptions(root, changes):
    with _writer(root):
        routes = {key: resolve(root, key) for key, enabled in changes.items() if enabled}
        for key, enabled in changes.items():
            if key not in funding.PACKS and key != FUND:
                raise ValueError('未知观测数据集')
            if enabled and routes[key].target not in _sources(key):
                raise ValueError('请先在设置中选择可用来源')
        with _connection(root) as db:
            for key, enabled in changes.items():
                if enabled:
                    route = routes[key]
                    routing.store(db, key, route.active, route.legacy)
                    db.execute('INSERT OR REPLACE INTO subscriptions VALUES (?, ?)', (key, ''))
                else:
                    db.execute('DELETE FROM subscriptions WHERE key=?', (key,))


def subscribe_many(root, selections):
    for key, provider in selections.items():
        if provider and resolve(root, key).target != provider:
            raise ValueError('来源与设置不一致')
    subscriptions(root, dict.fromkeys(selections, True))


def subscribe(root, key, provider, enabled):
    if enabled:
        subscribe_many(root, {key: provider})
        return
    subscriptions(root, {key: False})


@lru_cache(maxsize=64)
def _days(root, minute):
    return market_breadth.market_trading_dates(root)


@lru_cache(maxsize=64)
def _inspect(path, stamp, columns):
    frame = pl.read_parquet(path, columns=['date', 'provider', *columns])
    complete = frame.filter(pl.all_horizontal(pl.col(columns).is_not_null()))
    return set(complete['date']), set(frame['date']), sorted({name or '' for name in frame['provider']})


def _period(today):
    first = date(today.year, ((today.month - 1) // 3) * 3 + 1, 1)
    return first - timedelta(days=1)


def _daily_end(now):
    return now.date() if now.hour >= 16 else now.date() - timedelta(days=1)


def _daily(root, key, now, days, path=None):
    path = path if path is not None else funding.path(root, key)
    valid, present, owners = set(), set(), []
    if path.exists():
        stat = path.stat()
        valid, present, owners = _inspect(path, (stat.st_mtime_ns, stat.st_size), funding.PACKS[key].columns)
    end = _daily_end(now)
    sessions, source = calendar.merged(root, days, end)
    window = [day for day in sessions if day <= end][-WINDOW:]
    missing = [day for day in window if day not in valid]
    target = window[-1] if window else None
    weekday = end
    while weekday.weekday() >= 5:
        weekday -= timedelta(days=1)
    state = ('source_conflict' if len(owners) > 1 else 'calendar_unknown' if not target or (not source and target < weekday) else
             'missing' if not present else 'partial' if target in present and target not in valid else
             'behind' if target not in valid else 'gaps' if missing else 'covered')
    return {'latest': str(max(valid)) if valid else None, 'target': str(target) if target else None,
            'freshness': state, 'missing': len(missing), 'expected': len(window), 'owners': owners,
            'calendar_source': source, 'gaps': [str(day) for day in missing],
            'generation': f'{stat.st_mtime_ns if present else 0}:{target or ""}' if source else str(stat.st_mtime_ns) if present else ''}


def _fund(root, provider, now):
    period = _period(now.date())
    valid = crowding.FIRST <= period <= crowding.LAST
    points = []
    todo = []
    comparable_periods = []
    versions = []
    for quarter in (period, disclosures.previous_quarter(period)) if provider else ():
        if not crowding.FIRST <= quarter <= crowding.LAST:
            continue
        for fund in crowding.SAMPLE:
            key = disclosures.ReportKey(provider=provider, period=quarter, symbol=fund.symbol)
            point = disclosures.lookup(root, key, now.date())
            snapshot = disclosures._path(root, key)
            versions.append(snapshot.stat().st_mtime_ns if snapshot.exists() else 0)
            if point['concentration_pct'] is not None:
                comparable_periods.append(quarter)
            if quarter == period:
                points.append(point)
            if not point['top10_complete'] or point['concentration_pct'] is None:
                todo.append(key)
    count = sum(point['concentration_pct'] is not None for point in points)
    expected = len(crowding.SAMPLE) if valid else 0
    exists = provider and (any(versions) or next(disclosures.directory(root, provider).glob('*/*.json'), None))
    return {'latest': str(max(comparable_periods)) if comparable_periods else None, 'target': str(period), 'expected': expected, 'missing': expected - count,
            'owners': [provider] if exists else [], 'gaps': [f"{point['symbol']} · {'待核净资产' if point['top10_complete'] else '持仓未齐'}" for point in points if point['concentration_pct'] is None],
            'freshness': 'outside_cohort' if not valid else 'covered' if count == expected else 'partial' if any(point['reported_count'] for point in points) else 'missing',
            'generation': json.dumps(versions)}, todo


@observation.discovery()
def overview(root, now=None):
    now = now or cn_now()
    subs, history = _state(root)
    backoffs = _backoffs(history, now)
    days = _days(root, int(monotonic() // 60))
    items = []
    saved = routing.routes(root)
    for key in [*funding.PACKS, FUND]:
        sources = _sources(key)
        records = [run for run in history if run['key'] == key and (key not in subs or run['provider'] == subs[key])]
        last = next(iter(records), None)
        route = routing.Route('', None, None, 0)
        try:
            route = resolve(root, key, saved=saved, sources=sources, previous=subs.get(key, ''))
            data = _daily(root, key, now, days) if key != FUND else _fund(root, route.active, now)[0]
            records = [run for run in history if run['key'] == key and run['provider'] == route.target]
            last = next(iter(records), None)
        except (OSError, ValueError, KeyError, pl.exceptions.PolarsError) as exc:
            data = dict(latest=None, target=None, freshness='source_conflict' if isinstance(exc, SourceConflictError) else 'unreadable', expected=0, missing=0, owners=[], gaps=[], generation='')
        preparing = bool(route.active and route.target in sources and route.target != route.active)
        remaining = None
        if preparing:
            try:
                if key == FUND:
                    _, pending = _fund(root, route.target, now)
                    for old in disclosures.directory(root, route.active).glob('*/*.json'):
                        report = disclosures.ReportKey(provider=route.target, symbol=old.parent.name, period=date.fromisoformat(old.stem))
                        if not _comparable_report(root, route.active, report, now):
                            pending.append(report)
                    remaining = len({(item.symbol, item.period) for item in pending})
                else:
                    candidate = routing.file(root, key, route.target, route.legacy)
                    state = _daily(root, key, now, days, candidate)
                    retained = _snapshot_dates(funding.path(root, key), key, complete=False)
                    remaining = len((retained - _snapshot_dates(candidate, key)) | {date.fromisoformat(day) for day in state['gaps']})
            except (OSError, ValueError, KeyError, pl.exceptions.PolarsError):
                remaining = None
        items.append({**data, 'key': key, 'title': funding.PACKS[key].title if key != FUND else '主动基金季度持仓 · 固定样本',
                      'sources': sources, 'provider': route.target or None, 'active_provider': data['owners'][0] if len(data['owners']) == 1 else None,
                      'preparing': preparing, 'remaining': remaining, 'enabled': key in subs, 'last': last,
                      'has_snapshot': funding.path(root, key).is_file() if key != FUND else bool(next((Path(root) / 'observation_disclosures' / 'v1').glob('*/*/*.json'), None)),
                      'generation': f"{route.active or ''}:{data['generation']}", 'rate_limit_until': backoffs.get(route.target),
                      'last_success': next((row['finished'] for row in records if row['outcome'] in ('success', 'partial')), None),
                      'last_failure': next((row for row in records if row['outcome'] not in ('success', 'partial', 'running')), None)})
    return {'items': items, 'history': history[:40]}


def _recorded(root, key, provider, trigger, now, action, delay, coverage):
    start = monotonic()
    with _connection(root) as db:
        db.execute("UPDATE runs SET outcome='interrupted', message='上次任务中断' WHERE outcome='running'")
        run = db.execute('INSERT INTO runs (key,provider,started,trigger,outcome) VALUES (?,?,?,?,?)',
                         (key, provider, now.isoformat(), trigger, 'running')).lastrowid
    outcome, message = 'success', '检查完成'
    try:
        result = action()
        if result.get('incomplete'):
            outcome = 'partial'
            delay = 30 if key in funding.PACKS else delay
        if result.get('covered'):
            next_close = now.replace(hour=16, minute=0, second=0, microsecond=0)
            if next_close <= now:
                next_close += timedelta(days=1)
            delay = max(1, (next_close - now).total_seconds() / 60)
        message = result.get('message') or (f"本次取得 {result['complete']}/{result['sessions']} 个完整交易日" if 'complete' in result else '已检查季报快照')
        return result
    except Exception as exc:
        outcome, message = 'failed', str(exc) if isinstance(exc, (ValueError, ProviderRequestError)) else '同步失败，保留原快照'
        outcome = getattr(exc, 'reason', outcome)
        if outcome != 'no_data':
            delay = 24 * 60 if outcome == 'permission' else max(delay, 120)
        raise
    finally:
        facts = coverage()
        finished = now + timedelta(seconds=monotonic() - start)
        with _connection(root) as db:
            db.execute('UPDATE runs SET outcome=?, message=?, finished=?, due=? WHERE id=?',
                       (outcome, message[:300], finished.isoformat(), (finished + timedelta(minutes=delay)).isoformat(), run))
            db.execute('INSERT INTO run_details VALUES (?, ?)', (run, json.dumps(facts)))
            db.execute('DELETE FROM runs WHERE id <= ?', (run - 1000,))
            db.execute('DELETE FROM run_details WHERE id <= ?', (run - 1000,))


def run(root, key, provider, *, now=None, trigger='manual', days=None, report=None):
    now = now or cn_now()
    with _writer(root):
        subs, history = _state(root)
        route = resolve(root, key)
        if not route.target or (provider and provider != route.target):
            raise ValueError('请在设置中选择数据源，不能绕过当前路由')
        provider = route.target
        with _connection(root) as db:
            routing.store(db, key, route.active, route.legacy)
        switching = bool(route.active and route.active != provider)
        destination = routing.file(root, key, provider, route.legacy)
        if report is not None:
            report = report.model_copy(update={'provider': provider})
        if _backoffs(history, now).get(provider):
            if trigger == 'scheduled':
                return {'message': '该来源正在限频退避'}
            raise BlockingIOError('该来源正在限频退避，请在数据页显示的时间后重试')
        if trigger == 'scheduled':
            last = next((item for item in history if item['key'] == key and item['provider'] == provider), None)
            if key not in subs or (last and last['due'] and datetime.fromisoformat(last['due']) > now):
                return {'message': '未到检查时间'}
            if last and last['outcome'] == 'permission':
                return {'message': '权限受限，修复配置后请手动检查'}

        requested = {}

        @contextmanager
        def publish():
            with preferences.mutation():
                if preferences.observation_route(capability(key)) != (provider, route.revision):
                    raise BlockingIOError('路由已变更，未发布旧任务')
                yield

        def coverage():
            try:
                if report is not None:
                    point = disclosures.lookup(root, report, now.date())
                    return {'target': str(report.period), 'latest': str(report.period) if point['top10_complete'] else None}
                state = (_fund(root, provider, now)[0] if key == FUND else
                         _daily(root, key, now, _days(root, int(monotonic() // 60)), destination))
                return {**requested, **{field: state.get(field) for field in ('latest', 'target', 'missing', 'expected', 'generation', 'calendar_source')}}
            except (OSError, ValueError, KeyError, pl.exceptions.PolarsError):
                return requested

        def work():
            if provider not in _sources(key):
                raise ValueError('来源未配置或不可用')
            if key == FUND:
                if report is not None:
                    return disclosures.sync(root, report, loader.get_provider(provider).get_fund_disclosure, now.date(), publish=publish)
                fund_state, pending = _fund(root, provider, now)
                if switching:
                    if fund_state['freshness'] == 'outside_cohort':
                        raise ValueError('样本核验区间未覆盖当前报告期，保留原来源')
                    for old in disclosures.directory(root, route.active).glob('*/*.json'):
                        candidate = disclosures.ReportKey(provider=provider, symbol=old.parent.name, period=date.fromisoformat(old.stem))
                        if not _comparable_report(root, route.active, candidate, now):
                            pending.append(candidate)
                    pending = list({(item.symbol, item.period): item for item in pending}.values())
                if not pending:
                    return {'message': '核验范围内没有待补项'}
                tried = {name: row['started'] for row in reversed(history) if row['key'] == key and row['provider'] == provider for name in row.get('requests', ())}
                pending.sort(key=lambda item: tried.get(f'{item.symbol}:{item.period}', ''))
                requested['requests'] = [f'{item.symbol}:{item.period}' for item in pending[:20]]
                failures = []
                for item in pending[:20]:
                    try:
                        disclosures.sync(root, item, loader.get_provider(provider).get_fund_disclosure, now.date(), publish=publish)
                    except (ValueError, ProviderNoDataError) as exc:
                        failures.append(f'{item.symbol} {item.period}：{exc}')
                if failures or len(pending) > 20:
                    return {'message': '；'.join(failures) or '季报正在分批准备', 'incomplete': True}
                if switching and (_fund(root, provider, now)[1] or any(not _comparable_report(root, route.active, item, now) for item in pending)):
                    return {'message': '可比披露尚未齐备，保留原来源', 'incomplete': True}
                return {'message': f'已检查 {len(pending)} 份季报'}
            provider_impl = loader.get_provider(provider)
            local_days = _days(root, int(monotonic() // 60))
            if switching:
                retained = _snapshot_dates(funding.path(root, key), key, complete=False)
                existing = _daily(root, key, now, local_days, destination)
                if existing['freshness'] == 'covered' and retained <= _snapshot_dates(destination, key):
                    return {'covered': True, 'message': '新来源历史已就绪'}
            calendar.refresh(root, provider_impl, provider, now.date())
            end = _daily_end(now)
            sessions, _ = calendar.merged(root, local_days, end)
            if switching:
                state = _daily(root, key, now, local_days, destination)
                if state['freshness'] == 'calendar_unknown':
                    raise ValueError('交易日历待核实，保留原来源')
                required = retained | {date.fromisoformat(day) for day in state['gaps']}
                missing = required - _snapshot_dates(destination, key)
                if not missing:
                    return {'covered': True, 'message': '新来源历史已就绪'}
                wanted = _gap_batch(sorted(set(sessions) | required), missing, history, key, provider)
            elif days is not None:
                wanted = [day for day in sessions if day <= end][-days:]
            else:
                state = _daily(root, key, now, local_days, destination)
                if state['owners'] and state['owners'] != [provider]:
                    raise ValueError('请求来源与已有快照不符，请核查快照来源')
                if not state['target']:
                    raise ValueError('没有可确认的交易日，请检查交易日历或先同步日线')
                gaps = [date.fromisoformat(day) for day in state['gaps']]
                if not gaps:
                    return {'message': '本地日历待核实' if state['freshness'] == 'calendar_unknown' else '本地检查范围无缺口',
                            'covered': state['freshness'] == 'covered'}
                wanted = _gap_batch(sessions, set(gaps), history if trigger == 'scheduled' else [], key, provider)
            if wanted:
                requested.update(request_start=str(wanted[0]), request_end=str(wanted[-1]))
            result = funding.sync(root, key, wanted, provider_impl.get_observation_daily, provider, destination=destination, publish=publish)
            state = _daily(root, key, now, local_days, destination)
            return {**result, 'incomplete': result['complete'] < len(wanted) or bool(state['missing']) or bool(switching and required - _snapshot_dates(destination, key))}

        def prepare():
            result = work()
            first_snapshot = not route.active and (next(disclosures.directory(root, provider).glob('*/*.json'), None) if key == FUND else destination.exists())
            if first_snapshot or (switching and report is None and not result.get('incomplete')):
                with preferences.mutation(), _connection(root) as db:
                    if preferences.observation_route(capability(key)) != (provider, route.revision):
                        return {**result, 'message': '路由已变更，未发布旧任务'}
                    db.execute('UPDATE dataset_routes SET active=? WHERE key=?', (provider, key))
            return result

        record_key = f'{report.symbol}:{report.period}' if report is not None else key
        return _recorded(root, record_key, provider, trigger, now, prepare, 360 if key == FUND else 30, coverage)


def _snapshot_dates(path, key, *, complete=True):
    if not path.exists():
        return set()
    stat = path.stat()
    return _inspect(path, (stat.st_mtime_ns, stat.st_size), funding.PACKS[key].columns)[0 if complete else 1]


def _gap_batch(sessions, missing, history, key, provider):
    batches, batch = [], []
    for session in reversed(sessions):
        if batch and (session not in missing or len(batch) == 20):
            batches.append(batch[::-1])
            batch = []
        if session in missing:
            batch.append(session)
    if batch:
        batches.append(batch[::-1])
    attempts = [row for row in history if row['key'] == key and row['provider'] == provider and row.get('request_start')]
    return min(batches, key=lambda days: next((row['id'] for row in attempts if row['request_start'] <= str(days[-1]) and str(days[0]) <= row['request_end']), 0))


def _comparable_report(root, active, candidate, now):
    previous = candidate.model_copy(update={'provider': active})
    snapshot = disclosures._load(disclosures._path(root, previous))
    if not snapshot:
        return True
    cutoffs = {date.fromisoformat(day) + timedelta(days=1) for group in ('reports', 'assets') for day in snapshot[group] if day <= now.date().isoformat()}
    for cutoff in cutoffs:
        original = disclosures.lookup(root, previous, cutoff)
        target = disclosures.lookup(root, candidate, cutoff)
        if ((original['top10_complete'] and not target['top10_complete']) or
                (original['concentration_pct'] is not None and target['concentration_pct'] is None) or
                (original['status'] == 'disclosed' and target['status'] != 'disclosed')):
            return False
    return True


def tick(root, now=None):
    tick_time = now or cn_now()
    subs, history = _state(root)
    selected = preferences.observation_providers()
    subs = {key: source for key in subs if (source := selected[observation.FIELDS[capability(key)]]) in _sources(key)}
    if any(item['outcome'] == 'running' for item in history):
        try:
            with _writer(root), _connection(root) as db:
                db.execute("UPDATE runs SET outcome='interrupted', message='上次任务中断' WHERE outcome='running'")
        except BlockingIOError:
            return
    last = {run['key']: run for run in reversed(history) if subs.get(run['key']) == run['provider']}
    due = sorted(subs, key=lambda key: (last.get(key, {}).get('started', ''), key))
    throttled = _backoffs(history, tick_time)
    for key in [key for key in due if subs[key] not in throttled and last.get(key, {}).get('outcome') != 'permission'
                and (last.get(key, {}).get('due') or '') <= tick_time.isoformat()][:3]:
        try:
            with shared_heavy_job_limiter.slot(timeout=0):
                run(root, key, subs[key], now=now or cn_now(), trigger='scheduled')
        except (BlockingIOError, HeavyJobLimitTimeoutError, WorkBusyError):
            return
        except (ValueError, ProviderRequestError, OSError, pl.exceptions.PolarsError):
            logger.warning('观测订阅 %s 未完成，请在数据页查看原因', key)
