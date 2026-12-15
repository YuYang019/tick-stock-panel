"""Normalize broker TSV without retaining private columns or the source file."""

import csv
import hashlib
import io
import json
import re
from contextlib import suppress
from datetime import date, datetime, time
from decimal import Decimal, InvalidOperation

MAX_UPLOAD = 8 * 1024 * 1024
BUY = {'证券买入', '买入', '港股通买入'}
SELL = {'证券卖出', '卖出', '港股通卖出'}
TRANSFERS = {'银行转证券', '证券转银行'}
ACTIONS = {'股息红利差异', '股息红利差异扣税', '红利入账', '股息入账', '股息红利税补缴', '红股入账', '托管转出', '权证上账', '送股', '配股', '股份转入', '股份转出'}
OTHER = {'利息归本', '通用回购逆回', '通用回购逆回购', '通用回购逆回购购\ufffd', '指定交易', '港股通组合费', '港股通组合费收取', '交收资金冻结', '交收资金冻结取消', '拆出质押购回', '质押回购拆出'}


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def clean(value):
    return (value or '').strip().strip("'\"\ufeff").strip()


def number(value):
    n = Decimal(value.replace(',', ''))
    if not n.is_finite() or abs(n) > Decimal('1e15') or n.as_tuple().exponent < -12:
        raise ValueError
    return n


def day(value):
    return date.fromisoformat(value.replace('/', '-')).isoformat() if value else None


def decimal_text(value):
    return format(value.normalize(), 'f') if value else '0'


def symbol_for(code, exchange, market=''):
    if (exchange == '沪HK' or (not exchange and market == '8')) and re.fullmatch(r'\d{5}', code):
        return code + '.HK'
    if not re.fullmatch(r'\d{6}', code):
        raise ValueError
    if exchange:
        if exchange in {'上海Ａ股', '上海A股', '上海'}:
            return code + '.SH'
        if exchange in {'深圳Ａ股', '深圳A股', '深圳'}:
            return code + '.SZ'
        if exchange in {'北京Ａ股', '北京A股', '北京'}:
            return code + '.BJ'
        raise ValueError
    if market:
        if market == '2':
            return code + '.SH'
        if market == '1':
            return code + '.SZ'
        if market == ':':
            return code + '.BJ'
        raise ValueError
    if code.startswith(('60', '68', '51', '56', '58', '50')):
        return code + '.SH'
    if code.startswith(('00', '30', '15', '16', '18')):
        return code + '.SZ'
    if code.startswith(('4', '8', '92')):
        return code + '.BJ'
    raise ValueError


def parse_statement(content: bytes):
    try:
        text = content.decode('gb18030', errors='replace') if not content.startswith(b'\xef\xbb\xbf') else content.decode('utf-8-sig')
        reader = csv.reader(io.StringIO(text), delimiter='\t', strict=True)
        header = [re.sub(r'\s+', '', clean(c)) for c in next(reader)]
        if '证券代码' not in header or not ({'操作', '业务名称', '买卖标志', '业务说明'} & set(header)) or not (
            {'成交日期', '清算日期', '交收日期'} & set(header)
        ):
            raise ValueError
        result = []
        for values in reader:
            if not any(clean(v) for v in values):
                continue
            row = None
            if len(values) == len(header):
                raw = dict(zip(header, map(clean, values), strict=True))
                with suppress(ValueError, InvalidOperation):
                    row = normalize(raw)
            result.append((reader.line_num, row))
        if not result:
            raise ValueError
        return result
    except (UnicodeError, StopIteration, csv.Error, ValueError) as exc:
        raise ValueError('无法读取交割单：请上传带表头的 GB18030 TSV 文件') from exc


def normalize(raw):
    def val(*keys):
        return next((raw[k] for k in keys if raw.get(k)), '')

    operation = val('操作', '业务名称', '买卖标志', '业务说明')
    if operation in BUY | SELL:
        kind = 'buy' if operation in BUY else 'sell'
    elif operation in TRANSFERS:
        kind = 'transfer'
    elif operation in ACTIONS:
        kind = 'corporate_action'
    elif operation in OTHER:
        kind = 'other'
    else:
        raise ValueError
    occurred = val('发生日期')
    occurred = '' if occurred == '0' else occurred
    trade_day = day(val('成交日期') or (occurred if kind in {'buy', 'sell'} else ''))
    settlement = day(val('交收日期', '清算日期'))
    source_day = trade_day or settlement
    if not source_day:
        raise ValueError
    timestamp = val('成交时间', '发生时间')
    timestamp = time.fromisoformat(timestamp).isoformat() if timestamp not in {'', '0'} else ''
    currency = val('币种', '币种类别', '货币代码')
    if currency not in {'', '人民币', 'RMB', 'CNY'}:
        raise ValueError
    code, exchange, market = val('证券代码'), val('交易所名称'), val('市场代码')
    symbol = symbol_for(code, exchange, market) if kind in {'buy', 'sell', 'corporate_action'} else ''
    net = number(val('发生金额', '清算金额', '资金发生数') or '0')
    qty = price = fees = Decimal(0)
    balance = None
    balance_text = val('股票余额', '股份余额', '股份本次余额')
    if balance_text and kind in {'buy', 'sell'}:
        balance = number(balance_text)
        if balance < 0:
            raise ValueError
    if kind in {'buy', 'sell'}:
        qty = number(val('成交数量'))
        price = number(val('成交均价', '成交价格'))
        gross = number(val('成交金额'))
        if qty <= 0 or price <= 0 or gross <= 0 or (net >= 0 if kind == 'buy' else net <= 0):
            raise ValueError
        # The broker's signed cash movement already includes fees and taxes; some fee columns overlap.
        fees = -net - gross if kind == 'buy' else gross - net
        if fees < 0:
            raise ValueError
    if kind == 'transfer' and (net <= 0 if operation == '银行转证券' else net >= 0):
        raise ValueError
    row = {
        'date': source_day, 'reported_trade_date': trade_day, 'settlement_date': settlement,
        'time': timestamp, 'symbol': symbol, 'name': val('证券名称'), 'side': kind, 'operation': operation,
        'qty': decimal_text(qty), 'price': decimal_text(price), 'fees': decimal_text(fees),
        'net': decimal_text(net), 'balance': decimal_text(balance) if balance is not None else None,
    }
    stable_fields = {key: value for key, value in row.items() if key not in {'name', 'operation'}}
    fingerprint = digest(stable_fields)
    # Preserve the broker's explicit cash currency without changing historical deduplication keys.
    row['cash_currency'] = 'CNY' if currency else None
    # Optional evidence for account valuation. Never alter an existing broker deduplication key.
    if kind == 'corporate_action' and balance_text:
        with suppress(ValueError, InvalidOperation):
            if (after := number(balance_text)) >= 0:
                row['action_balance'] = decimal_text(after)
    cash_balance = val('资金本次余额', '资金余额')
    if cash_balance:
        with suppress(ValueError, InvalidOperation):
            row['cash_balance'] = decimal_text(number(cash_balance))
    broker_id = val('成交编号', '合同编号', '合同序号')
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,64}', broker_id) or not broker_id.strip('0'):
        broker_id = ''
    row['fingerprint'] = fingerprint
    row['identity'] = digest([source_day, symbol, broker_id]) if broker_id and kind in {'buy', 'sell'} else None
    return row


def now_utc():
    from datetime import UTC

    return datetime.now(UTC).isoformat(timespec='milliseconds')
