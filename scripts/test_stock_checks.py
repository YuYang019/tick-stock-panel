"""Negative examples for repository checks. Only temporary fixtures are modified."""

from zipfile import ZipFile


import check_agent_skills as skills
import lint_weekly_desk as desk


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
