"""Turn MA120 breakout events into weekly candidates for next-session execution."""

import argparse
from bisect import bisect_left
from datetime import date
from pathlib import Path

import polars as pl

START = date(2017, 12, 29)
END = date(2026, 12, 11)


def week_ends(days):
    """Use the market calendar, even if individual stocks are suspended."""
    ends = {}
    for day in sorted(days):
        ends[day.isocalendar()[:2]] = day
    # Without a later session, a terminal partial week is not confirmed.
    completed = list(ends.values())
    if completed and completed[-1].weekday() != 4:
        completed.pop()
    return completed


def candidates(events, bars, days):
    """A includes first confirmations, A_retry allows one re-entry, A_alt tests the trigger high."""
    ends = week_ends(days)
    events = list(events)
    needed = set(ends) | {day for day, _ in events}
    quotes = (
        bars.filter(pl.col("close").is_finite() & (pl.col("close") > 0))
        .sort("symbol", "date")
        .with_columns(ma=pl.col("close").rolling_mean(120).over("symbol"))
        .filter(pl.col("date").is_in(sorted(needed)) & (pl.col("volume") > 0))
        .select("date", "symbol", "close", "high", "ma")
    )
    lookup = {(d, s): (c, h, ma) for d, s, c, h, ma in quotes.iter_rows()}
    rows = []
    for trigger, symbol in events:
        high = lookup[trigger, symbol][1]
        start = bisect_left(ends, trigger)
        first = structural = failed = retried = False
        # Trigger week counts as week one. Missing quotes never extend expiry.
        for i in range(start, min(start + 4, len(ends))):
            day = ends[i]
            quote = lookup.get((day, symbol))
            if quote is None or quote[2] is None or not i:
                continue
            close, _, ma = quote
            if close < ma and first:
                failed = True
            prev = lookup.get((ends[i - 1], symbol))
            if prev is None or close <= ma or close <= prev[0]:
                continue
            score = 100 * (close / prev[0] - 1)
            if not first:
                rows.extend((day, symbol, score, case) for case in ("A", "A_retry"))
                first = True
            elif failed and not retried:
                rows.append((day, symbol, score, "A_retry"))
                retried = True
            if not structural and close > high:
                rows.append((day, symbol, score, "A_alt"))
                structural = True
    schema = {
        "day": pl.Date,
        "symbol": pl.String,
        "score": pl.Float64,
        "case": pl.String,
    }
    return (
        pl.DataFrame(rows, schema=schema, orient="row")
        .unique()
        .sort(
            ["day", "case", "score", "symbol"], descending=[False, False, True, False]
        )
    )


def generate(data, signals):
    events = pl.read_csv(
        signals, columns=["day", "symbol"], schema_overrides={"day": pl.Date}
    )
    symbols = events["symbol"].unique().to_list()
    files = sorted((data / "kline_daily_enriched").glob("date=*/part.parquet"))
    days = [date.fromisoformat(f.parent.name.removeprefix("date=")) for f in files]
    bars = (
        pl.scan_parquet(files)
        .select("date", "symbol", "close", "high", "volume")
        .filter(pl.col("symbol").is_in(symbols))
        .collect(engine="streaming")
    )
    return candidates(events.iter_rows(), bars, days).filter(
        pl.col("day").is_between(START, END)
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--signals", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    result = generate(args.data, args.signals)
    args.out.parent.mkdir(exist_ok=True, parents=True)
    result.write_csv(args.out)
    print(result.group_by("case").agg(pl.len(), pl.col("symbol").n_unique()))
