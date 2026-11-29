from contextlib import contextmanager
from contextvars import ContextVar

DAILY = 'observation_daily'
FUND = 'fund_disclosure'
FIELDS = {DAILY: 'observation_daily_provider', FUND: 'fund_disclosure_provider'}
PACK_LABELS = {'margin': '沪深融资', 'valuation': '沪深300估值', 'limits': '触板情绪', 'shibor': '银行间拆借报价',
               'if_quarter': '沪深300股指期货', 'convertible': '转债溢价', 'etf300': '沪深300 ETF',
               'etf500': '中证500 ETF', 'etf1000': '中证1000 ETF'}
METHODS = {DAILY: 'get_observation_daily', FUND: 'get_fund_disclosure'}
_discovery = ContextVar('observation_plugin_snapshot', default=None)


@contextmanager
def discovery():
    from app.data_providers.custom import loader

    token = _discovery.set(loader.list_plugins())
    try:
        yield
    finally:
        _discovery.reset(token)


def validate(doc):
    packs = doc.get('observation_packs')
    if DAILY not in doc.get('datasets', []):
        if 'observation_packs' in doc:
            raise ValueError('observation_packs 需要声明 observation_daily')
        return
    if not isinstance(packs, list) or not packs or any(not isinstance(key, str) or key not in PACK_LABELS for key in packs) or len(set(packs)) != len(packs):
        raise ValueError('observation_packs 需要非空、不重复的标准日包 ID')


def runtime_issue(doc, provider, capability, live):
    if capability not in live or not callable(getattr(provider, METHODS[capability], None)):
        return f'当前插件缺少 {METHODS[capability]} 能力'
    if capability == DAILY and set(doc.get('observation_packs', [])) != set(getattr(provider, 'observation_packs', ())):
        return 'observation_packs 与插件实现不一致'
    return ''


def plugins_for(capability, pack=None, *, available=True):
    from app.data_providers.custom import loader

    plugins = _discovery.get()
    return sorted(item['name'] for item in (loader.list_plugins() if plugins is None else plugins)
                  if capability in item['datasets'] and (pack is None or pack in item.get('observation_packs', ()))
                  and (not available or (item['available'] and not item.get('capability_issues', {}).get(capability))))
