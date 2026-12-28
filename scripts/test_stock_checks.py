"""Negative examples for repository checks. Only temporary fixtures are modified."""

from pathlib import Path
from zipfile import ZipFile


import check_agent_skills as skills
import lint_weekly_desk as desk


def test_both_stock_entry_points_link_to_product_decisions():
    # Root sessions do not automatically load the extension's instructions.
    for folder in (skills.ROOT, skills.ROOT / skills.DESK):
        guide = folder / "AGENTS.md"
        targets = {
            (folder / link.split("#", 1)[0]).resolve()
            for link in skills.LINK.findall(guide.read_text(encoding="utf-8"))
        }
        for name in ("principles.md", "stock-roadmap.md"):
            assert skills.ROOT / "docs/product" / name in targets, (guide, name)


def test_clean_checkout_and_negative_skill_cases(tmp_path):
    assert not skills.check(skills.ROOT)
    folder = tmp_path / ".agents/skills/stock-mode"
    folder.mkdir(parents=True)
    skill = folder / "SKILL.md"
    skill.write_text(
        "---\nname: wrong-name\ndescription: 测试入口\n---\n[缺少的说明](missing.md)\n",
        encoding="utf-8",
    )
    errors = "\n".join(skills.check(tmp_path))
    assert "wrong-name" in errors
    assert "missing.md" in errors
    assert "stock-verification" in errors


def test_skill_cannot_point_at_a_machine_file(tmp_path):
    page = tmp_path / "sample.md"
    page.write_text("[外部文件](../outside.md)\n", encoding="utf-8")
    assert skills.bad_links(tmp_path, page)


def test_zip_comparison_ignores_metadata_but_catches_unverified_changes(tmp_path):
    artifact = tmp_path / "weekly.zip"
    with ZipFile(artifact, "w") as z:
        z.writestr("frontend/extension.mjs", "v1")
    assert not desk.compare_zip(artifact, {"frontend/extension.mjs": b"v1"})
    errors = desk.compare_zip(
        artifact, {"frontend/extension.mjs": b"v2", "backend/extension.py": b"needed"}
    )
    assert any("frontend/extension.mjs" in s for s in errors)
    assert any("backend/extension.py" in s for s in errors)


def test_js_python_contracts_detect_drift():
    spec = desk.browser_contract(desk.build.page())
    assert not desk.contract_errors(spec)
    spec["fields"]["entry"][3] = 30
    spec["options"]["weights"]["push"][0] += 1
    spec["defaults"]["slots"] = 3
    errors = "\n".join(desk.contract_errors(spec))
    for name in ("entry", "push", "slots"):
        assert name in errors


def test_missing_tests_and_skips_block_delivery():
    assert desk.test_errors("<testsuites/>")
    assert desk.test_errors(
        '<testsuites><testcase name="a"><skipped/></testcase></testsuites>'
    )
    assert not desk.test_errors('<testsuites><testcase name="a"/></testsuites>')


def test_global_theme_regressions_but_not_chart_or_tag_exceptions(tmp_path):
    import check_ui_contracts as ui

    host = Path("frontend/src/index.css")
    style = ui.DESK / "desk-style.js"
    for relative in (host, style):
        (tmp_path / relative).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / relative).write_bytes((ui.ROOT / relative).read_bytes())
    template = (tmp_path / style).read_text(encoding="utf-8")
    assert not ui.check(tmp_path)

    def with_rule(rule):
        before, end = template.rsplit("`", 1)
        (tmp_path / style).write_text(before + rule + "`" + end, encoding="utf-8")
        return ui.check(tmp_path)

    assert not with_rule(".price {font-family: monospace} .tag {color:#639}")
    for bad in (
        ":host {--accent: 172 66% 57%}",
        ".wd5 {font: 18px sans-serif}",
        "@media (max-width:500px) { :host { --action: teal } }",
        "* {font-family: serif}",
    ):
        assert with_rule(bad), bad
    css = (tmp_path / host).read_text(encoding="utf-8")
    (tmp_path / host).write_text(css.replace("--accent:", "--renamed:"), encoding="utf-8")
    assert any("宿主缺少 --accent" in msg for msg in with_rule(""))


def test_copy_hints_do_not_block_or_flag_permission_messages(tmp_path, capsys):
    import check_ui_contracts as ui

    desk = tmp_path / ui.DESK
    desk.mkdir(parents=True)
    (desk / "sample.js").write_text(
        "// 核对账户\n请核对账户权限\n持仓复核口径", encoding="utf-8"
    )
    assert ui.review_copy(tmp_path) is None
    hints = capsys.readouterr().err
    assert "sample.js:3" in hints and "sample.js:2" not in hints and "sample.js:1" not in hints


def test_docker_script_allowlist_covers_the_actual_build_inputs():
    """Catch missing COPY sources without exposing all the development scripts."""
    from fnmatch import fnmatchcase
    import re

    dockerfile = (skills.ROOT / "Dockerfile").read_text(encoding="utf-8")
    inputs = set(re.findall(r"\bscripts/[\w.-]+\.py\b", dockerfile))
    rules = (skills.ROOT / ".dockerignore").read_text(encoding="utf-8").splitlines()

    # This repository uses a top-level scripts/* exclusion and literal
    # exceptions. Last matching rule wins for these flat file paths.
    def available(path):
        visible = True
        for rule in rules:
            if fnmatchcase(path, rule.removeprefix("!")):
                visible = rule.startswith("!")
        return visible

    assert "scripts/sync_weekly_validation.py" in inputs
    assert all((skills.ROOT / path).is_file() and available(path) for path in inputs)
    assert not available("scripts/test_market.py")
    assert not available("scripts/local-settings.txt")
