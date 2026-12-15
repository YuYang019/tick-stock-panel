"""Check the Stock skill index and its local references. No model call is needed."""

import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import threading

import yaml

ROOT = Path(__file__).resolve().parents[1]
SKILLS = Path(".agents/skills")
DESK = Path("examples/weekly_desk")
REQUIRED = {
    "stock-mode",
    "stock-requirements",
    "stock-product-design",
    "stock-ui-consistency",
    "stock-investment",
    "stock-market-structure",
    "stock-research",
    "stock-engineering",
    "stock-verification",
    "stock-retrospective",
}
# Project guidance uses relative Markdown links, including links across skills.
LINK = re.compile(r"\]\(([^)\n]+)\)")


def bad_links(root, page):
    errors = []
    for dest in LINK.findall(page.read_text(encoding="utf-8")):
        path = dest.split("#", 1)[0]
        if not path or path.startswith(("https://", "http://")):
            continue
        target = (page.parent / path).resolve()
        if (
            Path(path).is_absolute()
            or not target.is_relative_to(root)
            or not target.is_file()
        ):
            errors.append(f"{page.relative_to(root)} 引用无效或越出仓库: {dest}")
    return errors


def check(root):
    root = root.resolve()
    home = root / SKILLS
    pages = [root / "AGENTS.md", root / DESK / "AGENTS.md", root / "CLAUDE.md"]
    pages.extend(home.glob("stock-*/**/*.md"))
    pages.extend((root / "docs/product").rglob("*.md"))
    errors = []
    for page in pages:
        if not page.is_file():
            errors.append(f"缺少 {page.relative_to(root)}")
        elif not page.resolve().is_relative_to(root):
            errors.append(f"规范文件不能链接到仓库外: {page.relative_to(root)}")
        else:
            errors.extend(bad_links(root, page))
    index = (
        pages[0].read_text(encoding="utf-8")
        if pages[0].is_file() and pages[0].resolve().is_relative_to(root)
        else ""
    )
    names = REQUIRED | {d.name for d in home.glob("stock-*") if d.is_dir()}
    for name in sorted(names):
        entry = SKILLS / name / "SKILL.md"
        skill = root / entry
        if f"({entry.as_posix()})" not in index:
            errors.append(f"根 AGENTS.md 未路由到 {name}")
        if not skill.is_file() or not skill.resolve().is_relative_to(root):
            errors.append(f"缺少仓库内的 {entry}")
            continue
        text = skill.read_text(encoding="utf-8")
        match = re.match(r"\A---\n(.*?)\n---\n(.+)\Z", text, re.S)
        if not match or not match[2].strip():
            errors.append(f"{entry} 缺少 YAML 头或技能正文")
            continue
        try:
            meta = yaml.safe_load(match[1])
        except yaml.YAMLError:
            errors.append(f"{entry} 的 YAML 无效")
            continue
        if not isinstance(meta, dict):
            errors.append(f"{entry} 的 YAML 头必须是映射")
            continue
        if meta.get("name") != name or not re.fullmatch(
            r"stock-[a-z0-9]+(?:-[a-z0-9]+)*", name
        ):
            errors.append(f"{entry} 的 name 必须与目录相同，实际为 {meta.get('name')}")
        desc = meta.get("description")
        if not isinstance(desc, str) or not desc.strip():
            errors.append(f"{entry} 缺少 description")
    return errors


def discover(cwd):
    """Ask a clean Codex app-server for its actual catalog, without starting a model."""
    with tempfile.TemporaryDirectory() as home:
        env = dict(os.environ, CODEX_HOME=home, RUST_LOG="error")
        # Ask the CLI to compose its startup context without sending it to a model.
        prompt = subprocess.run(
            ["codex", "debug", "prompt-input"],
            cwd=cwd,
            env=env,
            text=True,
            encoding="utf-8",
            stdout=subprocess.PIPE,
            check=True,
            timeout=30,
        )
        rendered = json.dumps(json.loads(prompt.stdout), ensure_ascii=False)
        for guide in {ROOT / "AGENTS.md", cwd / "AGENTS.md"}:
            fragment = json.dumps(
                guide.read_text(encoding="utf-8").strip(), ensure_ascii=False
            )[1:-1]
            if fragment not in rendered:
                raise RuntimeError(f"{cwd.name} 未加载完整的 {guide.relative_to(ROOT)}")
        with subprocess.Popen(
            ["codex", "app-server", "--listen", "stdio://"],
            cwd=cwd,
            env=env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
            encoding="utf-8",
        ) as proc:
            timeout = threading.Timer(30, proc.kill)
            timeout.start()
            try:

                def call(method, params, seq=None):
                    msg = dict(method=method, params=params)
                    if seq is not None:
                        msg["id"] = seq
                    proc.stdin.write(json.dumps(msg) + "\n")
                    proc.stdin.flush()
                    if seq is None:
                        return None
                    for line in proc.stdout:
                        reply = json.loads(line)
                        if reply.get("id") == seq:
                            if "error" in reply:
                                raise RuntimeError(
                                    f"Codex {method} 调用失败，请检查 CLI 版本"
                                )
                            return reply["result"]
                    raise RuntimeError(f"Codex 未返回 {method} 的结果")

                call(
                    "initialize",
                    {"clientInfo": {"name": "stock_check", "version": "1"}},
                    1,
                )
                call("initialized", {})
                result = call(
                    "skills/list", {"cwds": [str(cwd)], "forceReload": True}, 2
                )
                return {
                    s["name"]
                    for row in result["data"]
                    for s in row["skills"]
                    if s["enabled"]
                    and Path(s["path"]).resolve().is_relative_to(ROOT / SKILLS)
                }
            finally:
                timeout.cancel()
                proc.stdin.close()
                try:
                    proc.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    proc.kill()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--codex", action="store_true", help="另用本机 Codex CLI 核对两个启动目录"
    )
    args = parser.parse_args()
    errors = check(ROOT)
    if args.codex and not errors:
        for cwd in (ROOT, ROOT / DESK):
            actual = discover(cwd)
            print(f"{cwd.name} · Codex 发现 {len(actual)} 个 Stock 技能")
            if missing := REQUIRED - actual:
                errors.append(f"{cwd.name} 未发现 {', '.join(sorted(missing))}")
    if errors:
        raise SystemExit("\n".join(errors))
    print("Stock 技能目录、项目入口与本地引用检查通过")


if __name__ == "__main__":
    main()
