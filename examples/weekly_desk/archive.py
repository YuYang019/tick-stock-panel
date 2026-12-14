"""Write public weekly observations after the host's daily and P0 sync."""

import argparse
from datetime import date
import json
from pathlib import Path

from fastapi import HTTPException

from .backend import changes, extension, swing


def run(data: Path, as_of: date | None, *, include_swing=False):
    cut = extension.complete_friday(as_of)
    report = json.loads(changes.read(data, as_of))
    if not report["archived"]:
        raise ValueError("无法保存周线记录，请核对存储权限和已有文件。")
    day = date.fromisoformat(report["day"])
    if (cut - day).days >= 7:
        raise ValueError(f"行情滞后或整周休市，最新记录为 {day}，请核对交易日历。")
    print(day, len(report["events"]), report["revision"])
    if include_swing:
        board = json.loads(swing.read(data, as_of))
        if not board["ready"] or board["day"] != report["day"]:
            raise ValueError("历史精选缺数据或观察周不符，未发布本期精选。")
        print(changes.archive(data, board, swing=True))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("--as-of", type=date.fromisoformat, action="append")
    parser.add_argument(
        "--swing", action="store_true", help="同时归档公开研究名单，供 26 周后复核"
    )
    args = parser.parse_args()
    try:
        for as_of in args.as_of or [None]:
            run(args.data, as_of, include_swing=args.swing)
    except HTTPException as exc:
        parser.error(exc.detail)
    except (OSError, KeyError, ValueError) as exc:
        parser.error(str(exc))
