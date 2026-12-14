"""Write public weekly observations after the host's daily and P0 sync."""

import argparse
from datetime import date
import json
from pathlib import Path

from fastapi import HTTPException

from .backend import changes, extension


def run(data: Path, as_of: date | None):
    cut = extension.complete_friday(as_of)
    report = json.loads(changes.read(data, as_of))
    if not report["archived"]:
        raise ValueError("无法保存周线记录，请核对存储权限和已有文件。")
    day = date.fromisoformat(report["day"])
    if (cut - day).days >= 7:
        raise ValueError(f"行情滞后或整周休市，最新记录为 {day}，请核对交易日历。")
    print(day, len(report["events"]), report["revision"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("--as-of", type=date.fromisoformat, action="append")
    args = parser.parse_args()
    try:
        for as_of in args.as_of or [None]:
            run(args.data, as_of)
    except HTTPException as exc:
        parser.error(exc.detail)
    except (OSError, KeyError, ValueError) as exc:
        parser.error(str(exc))
