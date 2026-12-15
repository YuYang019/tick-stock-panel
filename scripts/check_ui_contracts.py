"""Lint the shared weekly desk theme boundary. Rendered behaviour belongs in Playwright."""

from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
DESK = Path("examples/weekly_desk")
# Only tokens crossing the Shadow DOM boundary. Local tags, charts and semantic
# colours have their own roles and can legitimately use literals.
TOKENS = {
    "--canvas": "--base",
    "--bg": "--surface",
    "--lift": "--elevated",
    "--bd": "--border",
    "--ink": "--fg-primary",
    "--mut": "--fg-secondary",
    "--action": "--accent",
}
COPY_REVIEW = re.compile(r"核对账户(?!权限)|账户核对|持仓复核口径|同口径净值")


def theme_errors(host, sheet):
    """Inspect flat global declarations, including rules inside media queries."""
    errors = []
    found = set()
    sheet = re.sub(r"/\*.*?\*/", "", sheet, flags=re.S)
    host = re.sub(r"/\*.*?\*/", "", host, flags=re.S)
    for token in TOKENS.values():
        if not re.search(rf"(?<![\w-]){token}\s*:", host):
            errors.append(f"宿主缺少 {token}，检查 index.css 和主题映射")
    # Match declaration blocks only. Scope restrictions deliberately exclude
    # component fonts such as tabular numbers and indicator legends.
    for selectors, declarations in re.findall(r"([^{}]+)\{([^{}]*)\}", sheet):
        scopes = {s.strip() for s in selectors.split(",")}
        if not scopes.intersection({":host", ".wd5", "*"}):
            continue
        for decl in declarations.split(";"):
            prop, _, value = decl.partition(":")
            prop = prop.strip()
            value = value.removesuffix("!important").strip()
            if prop in TOKENS.values():
                errors.append(f"观察台全局作用域覆盖了宿主变量 {prop}")
            if prop in TOKENS:
                found.add(prop)
                token = TOKENS[prop]
                if not re.search(rf"var\(\s*{token}\s*[,)]", value):
                    errors.append(f"{prop} 需要引用宿主 {token}")
            if prop in {"font", "font-family"} and value != "inherit":
                errors.append("观察台全局字体需要继承宿主，数字字体应限定在局部")
    for missing in sorted(TOKENS.keys() - found):
        errors.append(f"缺少观察台主题映射 {missing}")
    return errors


def check(root=ROOT):
    host = (root / "frontend/src/index.css").read_text(encoding="utf-8")
    page = (root / DESK / "desk-style.js").read_text(encoding="utf-8")
    _, start, body = page.partition("`")
    if not start:
        return ["找不到观察台样式模板"]
    return theme_errors(host, body.rsplit("`", 1)[0])


def review_copy(root=ROOT):
    # Warnings only. Technical vocabulary in research notes can be appropriate.
    for path in sorted((root / DESK).glob("*.js")):
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if line.lstrip().startswith("//"):
                continue
            for phrase in COPY_REVIEW.findall(line):
                print(
                    f"文案提示 {path.name}:{number}「{phrase}」请确认用户知道要做什么",
                    file=sys.stderr,
                )


if __name__ == "__main__":
    review_copy()
    problems = check()
    if problems:
        raise SystemExit("\n".join(problems))
    print("周线观察台与宿主的主题变量契约通过")
