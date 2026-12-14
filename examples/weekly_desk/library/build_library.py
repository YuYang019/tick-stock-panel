"""Package daily confirmations via stock's resource service in temporary data roots."""

import argparse
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from app.config import settings
from app.factors import registry
from app.indicators.pipeline import invalidate_custom_signals
from app.services import resource_bundle
from app.strategy.engine import StrategyEngine

ROOTS = [
    {"kind": "strategy", "id": "custom_wd_" + name} for name in ("trend", "reclaim")
]


def engine_for(root):
    return StrategyEngine(
        strategy_dirs=[
            root / "strategies" / sub for sub in ("custom", "ai", "composite")
        ]
    )


def install(blob, engine, selected=None):
    uploads = [("weekly-resources.zip", blob)]
    pre = resource_bundle.inspect_resources(uploads)
    return resource_bundle.apply_resources(
        uploads,
        selected=selected or pre["roots"],
        overwrite=[],
        revision=pre["revision"],
        engine=engine,
        refresh=invalidate_custom_signals,
    )


def build():
    """Use only these standalone definitions, never any installed user strategies."""
    files = sorted(Path(__file__).with_name("resources").iterdir())
    with (
        TemporaryDirectory() as tmp,
        patch.object(settings, "data_dir", Path(tmp)),
        registry.isolated_registry(),
    ):
        engine = engine_for(Path(tmp))
        uploads = [
            (p.name, p.read_bytes()) for p in files if p.suffix in (".py", ".json")
        ]
        preview = resource_bundle.inspect_resources(uploads)
        resource_bundle.apply_resources(
            uploads,
            selected=preview["roots"],
            overwrite=[],
            revision=preview["revision"],
            engine=engine,
        )
        blob, _, report = resource_bundle.build_resources(Path(tmp), engine, ROOTS)
        if any(item["issues"] for item in report["entries"]):
            raise ValueError("原生资源导出预检失败")
        return blob


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    packed = build()
    with (
        TemporaryDirectory() as root,
        patch.object(settings, "data_dir", Path(root)),
        registry.isolated_registry(),
    ):
        print(install(packed, engine_for(Path(root))))
    args.output.write_bytes(packed)
