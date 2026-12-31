"""Descriptive cost of treating a historical analogue as a hard filter.

Read the unmodified query log written by outcomes.py. No strategy simulation.
"""

import argparse
import csv
import json
from pathlib import Path


def summarize(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        points = [
            row
            for row in csv.DictReader(stream)
            if row["trial"] == "all" and row["status"] == "ok"
        ]
    arms = {
        "all": lambda _: True,
        "negative_median": lambda r: float(r["median_prediction_test"]) < 0,
        "up_below_half": lambda r: float(r["up_rate_prediction_test"]) < 0.5,
        "below_matched_median": lambda r: (
            float(r["median_prediction_test"]) < float(r["median_prediction_base"])
        ),
    }
    summary = {}
    for tag, condition in arms.items():
        rows = [r for r in points if condition(r)]
        summary[tag] = {
            "queries": len(rows),
            "weeks": len({r["day"] for r in rows}),
            "up_30": sum(float(r["outcome"]) >= 0.30 - 1e-12 for r in rows),
            "down_20": sum(float(r["outcome"]) <= -0.20 + 1e-12 for r in rows),
        }
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("queries", type=Path)
    config = parser.parse_args()
    print(json.dumps(summarize(config.queries), ensure_ascii=False, indent=2))
