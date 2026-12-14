"""Save one normalized, timestamped Fuyao snapshot for offline market publication."""

import argparse
import os
import tempfile
from pathlib import Path

import polars as pl

from app.plugins.fuyao.provider import FuyaoProvider


def save_snapshot(root: Path, records: list[dict]) -> Path:
    if not records:
        raise ValueError("未取到行情")
    frame = pl.DataFrame(records, infer_schema_length=None)
    stamp = frame["timestamp"][0]
    if (
        not isinstance(stamp, int)
        or not 10**12 <= stamp < 10**13
        or frame["timestamp"].n_unique() != 1
        or frame["symbol"].null_count()
        or frame["symbol"].n_unique() != frame.height
        or frame["last_price"].null_count() == frame.height
    ):
        raise ValueError("快照的时间、标的或价格异常")
    folder = root.resolve() / "cache" / "fuyao"
    if folder.resolve() != folder:
        raise ValueError("快照目录不能为链接")
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"snapshot_{stamp}.parquet"
    with tempfile.NamedTemporaryFile(dir=folder, delete=False) as tmp:
        temp = Path(tmp.name)
    try:
        frame.write_parquet(temp)
        try:
            os.link(temp, path)
        except FileExistsError:
            if path.is_symlink() or not pl.read_parquet(path, glob=False).equals(frame):
                raise ValueError("该时间戳已有不同的快照") from None
    finally:
        temp.unlink(missing_ok=True)
    return path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    provider = FuyaoProvider()
    try:
        records = provider.get_realtime()
        print(save_snapshot(args.directory, records), len(records))
    finally:
        provider.close()


if __name__ == "__main__":
    main()
