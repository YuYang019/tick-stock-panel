-- DuckDB，工作目录为面板 DATA_DIR。只读 Parquet，不改动行情文件。
-- 更早记录仅供滚动窗口预热，以下所有结果限定在本次半年观察期。
CREATE OR REPLACE TEMP TABLE ma120_sample AS
WITH bars AS (
  SELECT symbol, date, high, low, close, volume, amount
  FROM read_parquet('kline_daily_enriched/date=*/part.parquet')
  WHERE symbol IN ('605499.SH', '002384.SZ', '300502.SZ') AND date <= DATE '2026-12-11'
  UNION ALL
  SELECT symbol, date, high, low, close, volume, amount
  FROM read_parquet('kline_index_daily/date=*/part.parquet')
  WHERE symbol IN ('000985.CSI', '000001.SH') AND date <= DATE '2026-12-11'
), measures AS (
  SELECT *,
    100 * (close / lag(close) OVER w - 1) AS pct,
    avg(close) OVER (w ROWS BETWEEN 119 PRECEDING AND CURRENT ROW) AS ma120,
    volume / avg(volume) OVER (w ROWS BETWEEN 20 PRECEDING AND 1 PRECEDING) AS vol20,
    amount / avg(amount) OVER (w ROWS BETWEEN 20 PRECEDING AND 1 PRECEDING) AS amt20,
    100 * (amount / lag(amount) OVER w - 1) AS delta_amt
  FROM bars WINDOW w AS (PARTITION BY symbol ORDER BY date)
)
SELECT * FROM measures
WHERE date >= DATE '2026-06-14'
ORDER BY symbol, date;

-- 复核日线、量能与收盘上穿。成交额单位为元，涨跌幅单位为百分数。
SELECT *, close > ma120 AND lag(close - ma120) OVER (
  PARTITION BY symbol ORDER BY date
) <= 0 AS crossed
FROM ma120_sample ORDER BY symbol, date;

-- 新生效的价格从下一根日线开始。每个情景的未来收盘固定为 price。
-- 第 k 日扣掉从旧到新第 k 个收盘。使用实际 MA120 作为起点。
WITH recent AS (
  SELECT date, close, ma120, row_number() OVER (ORDER BY date DESC) AS rn
  FROM ma120_sample WHERE symbol = '300502.SZ'
), scenarios(price) AS (
  VALUES (171.0), (180.0), (189.0)
), paths AS (
  SELECT price, 121 - rn AS k, date AS outgoing_date, close AS outgoing_close,
    max(ma120) FILTER (WHERE rn = 1) OVER (PARTITION BY price)
      + sum(price - close) OVER (PARTITION BY price ORDER BY date) / 120 AS projected
  FROM recent CROSS JOIN scenarios
  WHERE rn <= 120
  UNION ALL
  SELECT price, 1 - rn, NULL, NULL, ma120
  FROM recent CROSS JOIN scenarios WHERE rn <= 5
), moves AS (
  SELECT *, projected / lag(projected, 5) OVER (PARTITION BY price ORDER BY k) - 1 AS slope5
  FROM paths
), events AS (
  SELECT *, max(abs(slope5)) OVER (
    PARTITION BY price ORDER BY k ROWS BETWEEN 2 PRECEDING AND CURRENT ROW
  ) AS worst3
  FROM moves WHERE k > 0
)
SELECT price, count(*) AS bars,
  min(k) FILTER (WHERE price >= 0.95 * projected) AS near_day,
  min(k) FILTER (WHERE price >= outgoing_close) AS first_nonnegative_day,
  min(k) FILTER (WHERE k >= 3 AND worst3 <= 0.005) AS flat_day,
  min(k) FILTER (WHERE slope5 >= 0) AS first_nonnegative_5d,
  max(k) FILTER (WHERE abs(slope5) > 0.005) + 1 AS flat_through_day120,
  round(max(projected) FILTER (WHERE k = 60), 2) AS ma_day60
FROM events GROUP BY price ORDER BY price;
