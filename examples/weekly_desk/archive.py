"""Write public weekly observations after the host's daily and P0 sync."""

import argparse
from datetime import date
import json
from pathlib import Path

from fastapi import HTTPException

from .backend import advice, agent, changes, extension, swing


def comparison(snapshot, board, context):
    """Freeze research orders before any trade, capacity decision or forward evaluation."""
    if (
        not context["ready"]
        or context["selection_revision"] != board["revision"]
        or snapshot["swing"]["source_id"] != board["source_id"]
        or context["source_id"] != board["source_id"]
        or snapshot["day"] != board["day"]
        or context["day"] != board["day"]
    ):
        raise ValueError("线索与原榜版本不符，未归档模拟顺位。")
    stocks = agent.records(snapshot)
    rows = {}
    gain_limit = advice.Rules().maxGain
    for candidate in board["candidates"]:
        if not candidate["trend_rank"]:
            continue
        symbol = candidate["symbol"]
        q = stocks[symbol]
        rows[symbol] = dict(
            rank=candidate["trend_rank"],
            r13=q["r13"],
            vol=q["vol"],
            adv20=candidate["adv20"],
            danger=q["danger"],
            twice=q["twice"],
            evidence=context["rows"][symbol],
        )
    baseline = sorted(rows, key=lambda s: rows[s]["rank"])
    volume = sorted(baseline, key=lambda s: (rows[s]["vol"] or 0) < 1.5)
    reentry = sorted(
        baseline, key=lambda s: rows[s]["evidence"]["reentry"]["seen"] is not True
    )
    record = dict(
        version="weekly-trend-orders-v1",
        day=board["day"],
        state=board["market"]["state"],
        selection_revision=board["revision"],
        source_id=board["source_id"],
        context_revision=context["revision"],
        context_version=context["version"],
        watch_only=True,
        volume_threshold=1.5,
        default_max_gain=gain_limit,
        rows=rows,
        baseline=baseline,
        volume_first=volume,
        reentry_first=reentry,
    )
    return dict(record, revision=swing._digest(record))


def run(data: Path, as_of: date | None, *, include_swing=False, include_context=False):
    cut = extension.complete_friday(as_of)
    report = json.loads(changes.read(data, as_of))
    if not report["archived"]:
        raise ValueError("无法保存周线记录，请核对存储权限和已有文件。")
    day = date.fromisoformat(report["day"])
    if (cut - day).days >= 7:
        raise ValueError(f"行情滞后或整周休市，最新记录为 {day}，请核对交易日历。")
    print(day, len(report["events"]), report["revision"])
    if include_swing or include_context:
        options = {"include_context": True} if include_context else {}
        board = json.loads(swing.read(data, cut, **options))
        context = board.pop("context", None)
        if not board["ready"] or board["day"] != report["day"]:
            raise ValueError("历史精选缺数据或观察周不符，未发布本期精选。")
        print(changes.archive(data, board, swing=True))
        if include_context:
            if not context:
                raise ValueError("缺少趋势观察线索，未保存模拟顺位。")
            record = comparison(
                json.loads(extension.snapshot(data, cut)), board, context
            )
            print(changes.publish(data / "research/weekly-context", record))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("--as-of", type=date.fromisoformat, action="append")
    parser.add_argument(
        "--swing", action="store_true", help="同时归档公开研究名单，供 26 周后复核"
    )
    parser.add_argument(
        "--context",
        action="store_true",
        help="同时归档原榜、趋势观察线索与两套模拟顺位，包含 --swing",
    )
    args = parser.parse_args()
    try:
        for as_of in args.as_of or [None]:
            run(
                args.data, as_of, include_swing=args.swing, include_context=args.context
            )
    except HTTPException as exc:
        parser.error(exc.detail)
    except (OSError, KeyError, ValueError) as exc:
        parser.error(str(exc))
