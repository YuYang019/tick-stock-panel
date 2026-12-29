"""Small artificial market. All outputs live under a new test data directory."""

from datetime import timedelta
from hashlib import sha256
import json
from math import sin

import polars as pl


def _close(i, week):
    # A persistent leader, pullbacks, a recovery after a long decline, and
    # an underwater holding. Keep the screeners and chart APIs unmodified.
    if i == 0:
        return 120 if week == 0 else 98 - week * 0.6
    if i == 1:
        return 32 - week * 0.15
    if i == 98:
        # Flat before the final four weeks, then a volume-backed 26-week high.
        return {-3: 107, -2: 115, -1: 124, 0: 135}.get(week, 100)
    if i < 10:
        return (50 + i) * (1.009**week) * (0.98 if week == 0 else 1)
    if i < 22:
        return (
            (25 + i)
            * (1.016**week)
            * (1.045 if week == 0 else 1 + 0.043 * sin(week * 2))
        )
    if i in (22, 23):
        return 23 if week == 0 else 21
    return (35 + i / 3) * (1.004**week) + 1.8 * sin(week + i)


def seed(root, friday):
    home = root / "research/p0"
    objects = home / "objects"
    objects.mkdir(parents=True)
    files = {}

    def put(key, frame):
        path = home / "staging.parquet"
        frame.write_parquet(path)
        digest = sha256(path.read_bytes()).hexdigest()
        path.replace(objects / (digest + ".parquet"))
        files[key] = {"sha256": digest}

    symbols = [f"600{i:03d}.SH" for i in range(100)]
    industries = ["通信", "电子", "机械设备", "汽车", "银行"]
    members = pl.DataFrame(
        {
            "ts_code": symbols,
            "in_date": ["20000101"] * len(symbols),
            "out_date": pl.Series([None] * len(symbols), dtype=pl.String),
            "name": ["演示通信", "演示材料"]
            + [f"测试标的{i:02d}" for i in range(2, len(symbols))],
            "l1_name": [industries[i % 5] for i in range(len(symbols))],
            "l2_name": ["合成行业"] * len(symbols),
            "l3_name": [
                f"测试设备与精密零部件行业{i % 10}" for i in range(len(symbols))
            ],
            "l3_code": [str(i % 10) for i in range(len(symbols))],
        }
    )
    instruments = root / "instruments"
    instruments.mkdir()
    members.select(
        symbol=pl.col("ts_code"),
        name=pl.col("name"),
        code=pl.col("ts_code").str.slice(0, 6),
        exchange=pl.lit("SH"),
        region=pl.lit("CN"),
        type=pl.lit("stock"),
        listing_date=pl.lit("2000-01-01"),
        total_shares=pl.lit(1e9),
        float_shares=pl.lit(5e8),
        tick_size=pl.lit(0.01),
        as_of=pl.lit(friday),
        limit_up=pl.lit(None),
        limit_down=pl.lit(None),
    ).write_parquet(instruments / "instruments.parquet")
    put("index_member_all/Y", members)
    put("index_member_all/N", members.head(0))
    dates = []
    for week in range(-85, 1):
        for offset in (-4, -2, 0):
            day = friday + timedelta(weeks=week, days=offset)
            dates.append(day.strftime("%Y%m%d"))
            closing = [
                round(_close(i, week) * (1 + offset / 1000), 2)
                for i in range(len(symbols))
            ]
            volume = [
                200000.0 * (2 if week == 0 and i in (0, 22, 23, 98) else 1)
                for i in range(len(symbols))
            ]
            # A rising interval for historical trend participation, followed
            # by the original falling market in the recent 26 weeks.
            index = 3000.0 - 10 * week if week >= -25 else 3500.0 + 10 * week
            for category, codes, prices, volumes in [
                ("daily", symbols, closing, volume),
                ("index_daily", ["000985.SH"], [index], [1e7 if week else 5e6]),
            ]:
                frame = pl.DataFrame(
                    {
                        "symbol": codes,
                        "date": [day] * len(codes),
                        "close": prices,
                        "volume": volumes,
                    }
                )
                c = pl.col("close")
                frame = frame.with_columns(
                    open=c * 0.998,
                    high=c * 1.005,
                    low=c * 0.995,
                    amount=c * pl.col("volume") * 100,
                )
                for enriched in (False, True):
                    name = category
                    if enriched:
                        name = (
                            "index_enriched"
                            if category == "index_daily"
                            else "daily_enriched"
                        )
                        frame = frame.with_columns(
                            raw_close=c, raw_high=pl.col("high"), raw_low=pl.col("low")
                        )
                    folder = root / f"kline_{name}" / f"date={day}"
                    folder.mkdir(parents=True)
                    frame.write_parquet(folder / "part.parquet")

    calendar = pl.DataFrame({"trade_date": dates}).join(
        pl.DataFrame({"ts_code": symbols}), how="cross"
    )
    for month in sorted({day[:6] for day in dates}):
        part = calendar.filter(pl.col("trade_date").str.starts_with(month))
        put(
            "features/" + month,
            part.with_columns(
                listed=pl.lit(True), is_st=pl.lit(False), is_suspended=pl.lit(False)
            ),
        )
        # The industry return needs the prior week's float weight. Keep the
        # existing total valuation and the instruments' 50% float ratio.
        put(
            "daily_basic/" + month + "01",
            part.with_columns(total_mv=pl.lit(1e6), circ_mv=pl.lit(5e5)),
        )
    # A calendar with synthetic non-trading Tuesdays and Thursdays is intentional.
    put(
        "stock_basic/L",
        members.select("ts_code", "name", delist_date=pl.lit(None, dtype=pl.String)),
    )
    put(
        "stock_basic/D",
        members.head(0).select(
            "ts_code", "name", delist_date=pl.lit(None, dtype=pl.String)
        ),
    )
    raw = root / "research/weekly-validation-inputs"
    for name in ["suspend_d", "stk_limit"]:
        (raw / name).mkdir(parents=True)
    stop = calendar.head(0).with_columns(
        suspend_timing=pl.lit(None, dtype=pl.String),
        suspend_type=pl.lit(None, dtype=pl.String),
    )
    stop.write_parquet(raw / "suspend_d/test.parquet")
    calendar.with_columns(
        up_limit=pl.lit(10000.0), down_limit=pl.lit(0.01)
    ).write_parquet(raw / "stk_limit/test.parquet")
    natural = [(friday - timedelta(days=i)).strftime("%Y%m%d") for i in range(86 * 7)]
    pl.DataFrame(
        dict(cal_date=natural, is_open=[int(d in dates) for d in natural])
    ).write_parquet(raw / "cal.parquet")
    (raw / "coverage.json").write_text(json.dumps(dict(through=dates[-1])))
    (home / "current.json").write_text(json.dumps({"end": dates[-1], "files": files}))
