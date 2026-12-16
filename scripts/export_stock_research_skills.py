"""Package just the investment skills for a local Agent client, without developer instructions."""

import argparse
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1] / ".agents" / "skills"
SKILLS = (
    "equity-research",
    "narrative",
    "narrative-cycle",
    "expectation-gap",
    "route-robustness",
    "narrative-leader",
    "catalyst",
    "narrative-failure",
    "new-theme",
    "tech-growth",
    "metals-cycle",
    "healthcare",
    "financials",
    "industrial",
    "consumer",
    "assets",
    "valuation-cases",
    "thesis-review",
)


def export(path):
    files = []
    for name in SKILLS:
        directory = ROOT / ("stock-" + name)
        if not (directory / "SKILL.md").is_file():
            raise ValueError(directory)
        files.extend(directory.glob("SKILL.md"))
        files.extend(directory.glob("references/*.md"))
    files.append(ROOT / "stock-valuation-cases/scripts/scenarios.py")
    path.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(path, "x", ZIP_DEFLATED) as archive:
        for file in sorted(files):
            if not file.resolve().is_relative_to(ROOT):
                raise ValueError(file)
            archive.write(file, file.relative_to(ROOT))
    return len(files)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("zip", type=Path)
    print(f"已打包 {len(SKILLS)} 项技能，共 {export(parser.parse_args().zip)} 个文件")
