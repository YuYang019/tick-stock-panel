"""Run repository and weekly desk checks from any working directory."""

import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
DESK = ROOT / "examples/weekly_desk"
sys.path.insert(0, str(ROOT))
from examples.weekly_desk import build  # noqa: E402


def browser_contract(page):
    # Only evaluate the trusted local build. An optional release ZIP is *data*.
    probe = """
console.log(JSON.stringify({
    id:weeklyDeskPack.id, api:weeklyDeskPack.apiVersion,
    fields:wdRuleFields, defaults:wdRuleDefaults, options:wdOptions({})
}))
"""
    result = subprocess.run(
        ["node", "--input-type=module"],
        input=page + probe,
        text=True,
        encoding="utf-8",
        cwd=ROOT,
        stdout=subprocess.PIPE,
        check=True,
    )
    return json.loads(result.stdout)


def contract_errors(front):
    from examples.weekly_desk.backend import advice, scores

    errors = []

    def compare(path, actual, expected):
        if actual != expected or isinstance(actual, bool) != isinstance(expected, bool):
            errors.append(f"{path} 前端 {actual!r} 与后端 {expected!r} 不一致")

    def compare_fields(name, actual, expected):
        for key in expected.keys() | actual.keys():
            compare(
                f"{name}.{key}", actual.get(key, "<缺项>"), expected.get(key, "<缺项>")
            )

    compare_fields("rules", front["defaults"], advice.Rules().model_dump())
    schema = advice.Rules.model_json_schema()["properties"]
    bounds = {}
    percentages = {}
    for key, prop in schema.items():
        rule = prop.get("anyOf", [prop])[0]
        if rule["type"] == "boolean":
            continue
        percentages[key] = rule["type"] == "number"
        factor = 100 if percentages[key] else 1
        bounds[key] = [rule["minimum"] * factor, rule["maximum"] * factor]
    # The joint pause < lock constraint narrows the valid whole-percent inputs.
    bounds["pause"][1] = min(bounds["pause"][1], bounds["lock"][1] - 1)
    bounds["lock"][0] = max(bounds["lock"][0], bounds["pause"][0] + 1)
    compare_fields("range", {k: v[2:] for k, v in front["fields"].items()}, bounds)
    for key, field in front["fields"].items():
        if key in bounds:
            compare(
                f"percent.{key}",
                field[1] == "%",
                percentages[key],
            )
    opts = dict(front["options"])
    compare_fields("weights", opts.pop("weights"), scores.WEIGHTS)
    compare_fields("pressure", opts.pop("pressure"), advice.Pressure().model_dump())
    compare_fields("signals", opts, scores.Settings().model_dump(exclude={"weights"}))
    return errors


def compare_zip(path, expected):
    errors = []
    with ZipFile(path) as z:
        files = set(z.namelist())
        if len(files) != len(z.namelist()):
            errors.append("安装包包含重复条目")
        for name in sorted(files ^ expected.keys()):
            errors.append(f"安装包多出或遗漏文件 {name}")
        for name in sorted(files & expected.keys()):
            content = expected[name]
            if z.getinfo(name).file_size != len(content) or z.read(name) != content:
                errors.append(f"安装包与当前源码不一致 {name}")
    return errors


def lint(artifact=None):
    import yaml
    from examples.weekly_desk.backend import agent, extension
    from check_agent_skills import check
    from check_ui_contracts import check as check_ui, review_copy

    errors = check(ROOT) + check_ui(ROOT)
    review_copy(ROOT)
    manifest = yaml.safe_load((DESK / "extension.yaml").read_text(encoding="utf-8"))
    version = manifest["version"]
    page = build.page()
    # Each runtime fragment must be part of the self-contained Page Pack exactly once.
    for js in sorted(DESK.glob("*.js")):
        if page.count(js.read_text(encoding="utf-8")) != 1:
            errors.append(f"请检查 build.page 清单，{js.name} 缺失或重复")
    expected = {
        p.relative_to(DESK).as_posix(): p.read_bytes()
        for p in [DESK / "extension.yaml", *(DESK / "backend").rglob("*.py")]
    }
    expected["frontend/extension.mjs"] = page.encode()
    with tempfile.TemporaryDirectory() as temp:
        built = Path(temp) / "weekly.zip"
        build.build(built)
        errors += compare_zip(built, expected)
    if artifact:
        errors += compare_zip(artifact, expected)
    if version != agent.VERSION:
        errors.append("扩展清单和 Agent 返回的扩展版本不一致")
    for doc in [DESK / "README.md", ROOT / "docs/research/weekly-agent.md"]:
        if f"weekly-desk-v{version}.zip" not in doc.read_text(encoding="utf-8"):
            errors.append(f"{doc.name} 缺少当前版本 {version} 的安装包说明")
    if not errors:
        front = browser_contract(page)
        if not front["id"] == manifest["id"] == extension.EXTENSION_ID:
            errors.append("Page Pack、清单及后端扩展 ID 不一致")
        if (
            not front["api"]
            == manifest["extension_api_version"]
            == extension.EXTENSION_API_VERSION
        ):
            errors.append("扩展 API 版本不一致")
        errors += contract_errors(front)
    if errors:
        raise SystemExit("\n".join(errors))
    print(f"Stock 规范、技能、构建清单、版本和前后端契约通过 · {version}", flush=True)


def test_errors(xml):
    cases = list(ET.fromstring(xml).iter("testcase"))
    if not cases:
        return ["未执行任何测试"]
    return [
        f"测试未通过或被跳过: {t.get('name')}"
        for t in cases
        if any(t.find(tag) is not None for tag in ("skipped", "failure", "error"))
    ]


def backend():
    subprocess.run(
        [
            sys.executable,
            "-m",
            "ruff",
            "check",
            # Keep the existing weekly checks stable across Ruff 0.17 default changes.
            "--select",
            "E4,E7,E9,F",
            "examples/weekly_desk",
            "scripts/check_agent_skills.py",
            "scripts/check_ui_contracts.py",
            "scripts/sync_weekly_validation.py",
            "tests/e2e/weekly-desk",
            "scripts/lint_weekly_desk.py",
            "scripts/test_stock_checks.py",
        ],
        cwd=ROOT,
        check=True,
    )
    with tempfile.TemporaryDirectory() as temp:
        result = Path(temp) / "results.xml"
        env = dict(
            os.environ,
            PYTHONPATH=os.pathsep.join(
                str(ROOT / p) for p in (".", "backend", "scripts")
            ),
        )
        subprocess.run(
            [
                sys.executable,
                "-m",
                "pytest",
                "--import-mode=importlib",
                "-q",
                f"--junitxml={result}",
                "scripts/test_stock_checks.py",
                "examples/weekly_desk",
                "backend/tests/test_extension_packages.py",
                "backend/tests/test_lots.py",
            ],
            cwd=ROOT,
            env=env,
            check=True,
        )
        if errors := test_errors(result.read_bytes()):
            raise SystemExit("\n".join(errors))


def frontend():
    subprocess.run(
        ["node", "-e", "require('jsdom')"], cwd=ROOT / "frontend", check=True
    )
    tests = sorted(DESK.glob("*.test.mjs"))
    if not tests:
        raise SystemExit("未找到观察台前端测试")
    count = 0
    for path in tests:
        # Node versions can hide per-test skips behind a passing file in --test mode.
        run = subprocess.run(
            ["node", "--test-reporter=junit", str(path)],
            cwd=ROOT,
            stdout=subprocess.PIPE,
        )
        if run.returncode:
            print(run.stdout.decode("utf-8", errors="replace"), file=sys.stderr)
            raise SystemExit(f"{path.name} 失败")
        if errors := test_errors(run.stdout):
            raise SystemExit(f"{path.name}\n" + "\n".join(errors))
        count += sum(1 for _ in ET.fromstring(run.stdout).iter("testcase"))
    print(f"观察台前端 · {len(tests)} 个文件，{count} 项通过，0 跳过")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--only", choices=["lint", "backend", "frontend"], help="默认执行全部检查"
    )
    parser.add_argument("--package", type=Path, help="核对待交付 ZIP 及当前源码")
    args = parser.parse_args()
    if args.only == "frontend" and args.package:
        parser.error("--package 需要运行 lint")
    if args.only != "frontend":
        lint(args.package)
    if args.only in (None, "backend"):
        backend()
    if args.only in (None, "frontend"):
        frontend()


if __name__ == "__main__":
    main()
