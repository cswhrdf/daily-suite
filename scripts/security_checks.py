"""仓库安全约定静态检查脚本。

零第三方依赖，仅使用标准库。检查项分后端与前端两组：

后端：

1. mass assignment：各业务应用（tags/stickynotes/todos/events/notes/plugins）的
   ``serializers.py`` 中所有 ``ModelSerializer`` 的
   ``Meta.fields`` 不得使用 ``"__all__"``，也不得包含归属字段 ``"owner"``；
2. 限流配置：``settings/base.py`` 必须声明全局限流类与速率，
   ``LoginView`` 必须通过 ``throttle_scope = "login"`` 单独限流。

前端：

3. 危险 HTML 渲染：``apps/web/src`` 下源码不得出现 ``v-html``、``innerHTML``、
   ``outerHTML``、``insertAdjacentHTML``、``dangerouslySetInnerHTML``、
   ``document.write`` 等直接注入 HTML 的用法。

用法：``python3 scripts/security_checks.py [--scope backend|frontend|all]``。

任一检查失败以退出码 1 结束；全部通过以退出码 0 结束，并输出 ✅。
"""

from __future__ import annotations

import argparse
import ast
import re
import sys
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from pathlib import Path

# 仓库根：本文件位于 <root>/scripts/security_checks.py，
# 因此向上两级即可定位，与调用方的工作目录无关。
REPO_ROOT = Path(__file__).resolve().parent.parent

BACKEND_DIR = REPO_ROOT / "apps" / "backend"
FRONTEND_SRC_DIR = REPO_ROOT / "apps" / "web" / "src"

# 各业务应用的序列化器文件；mass assignment 检查逐个扫描。
SERIALIZER_PATHS = tuple(
    BACKEND_DIR / app / "serializers.py"
    for app in ("tags", "stickynotes", "todos", "events", "notes", "plugins")
)
BASE_SETTINGS_PATH = BACKEND_DIR / "config" / "settings" / "base.py"
AUTH_VIEWS_PATH = BACKEND_DIR / "config" / "auth_views.py"

# 扫描前端源码时跳过的目录名。
SKIP_DIR_NAMES = frozenset({"node_modules", "coverage", "allure-results", "test-results", "dist"})

# 前端需要扫描的源码扩展名。
FRONTEND_SUFFIXES = frozenset({".vue", ".ts", ".tsx", ".js", ".jsx"})

# 危险 HTML 渲染 API 的正则；``v-html`` 允许两侧为空白或属性边界。
DANGEROUS_HTML_PATTERN = re.compile(
    r"v-html|innerHTML|outerHTML|insertAdjacentHTML|dangerouslySetInnerHTML|document\.write",
)

# ``Meta.fields`` 中禁止出现的字符串。
FORBIDDEN_FIELD_NAMES = frozenset({"__all__", "owner"})


@dataclass(frozen=True)
class Violation:
    """一条违规记录：文件、行号、原因。"""

    path: Path
    line: int
    reason: str

    def render(self) -> str:
        """渲染成 ``文件:行号: 原因`` 的一行文本。"""
        return f"{self.path.relative_to(REPO_ROOT)}:{self.line}: {self.reason}"


def _is_model_serializer_base(base: ast.expr) -> bool:
    """判断基类表达式是否指向 ``ModelSerializer``。

    兼容三种写法：``ModelSerializer``、``serializers.ModelSerializer``，
    以及带泛型参数的 ``serializers.ModelSerializer[Model]``（Subscript）。
    """
    if isinstance(base, ast.Subscript):
        return _is_model_serializer_base(base.value)
    if isinstance(base, ast.Name):
        return base.id == "ModelSerializer"
    if isinstance(base, ast.Attribute):
        return base.attr == "ModelSerializer"
    return False


def _extract_string_values(node: ast.expr) -> list[str] | None:
    """从 Tuple/List/Set 常量中提取字符串值；无法静态解析时返回 None。"""
    if not isinstance(node, (ast.Tuple, ast.List, ast.Set)):
        return None
    values: list[str] = []
    for element in node.elts:
        if not (isinstance(element, ast.Constant) and isinstance(element.value, str)):
            return None
        values.append(element.value)
    return values


def _find_meta_class(class_node: ast.ClassDef) -> ast.ClassDef | None:
    """返回类体内名为 ``Meta`` 的嵌套类，找不到返回 None。"""
    for body_item in class_node.body:
        if isinstance(body_item, ast.ClassDef) and body_item.name == "Meta":
            return body_item
    return None


def _find_assignment(class_node: ast.ClassDef, target_name: str) -> ast.stmt | None:
    """在类体（含嵌套 Meta 之外的一层）查找对指定名字的赋值语句。"""
    for body_item in class_node.body:
        if isinstance(body_item, ast.Assign):
            for target in body_item.targets:
                if isinstance(target, ast.Name) and target.id == target_name:
                    return body_item
    return None


def check_mass_assignment() -> tuple[list[Violation], list[str]]:
    """检查序列化器的 mass assignment 风险，返回（违规列表，提示列表）。"""
    violations: list[Violation] = []
    notes: list[str] = []

    for path in SERIALIZER_PATHS:
        if not path.is_file():
            violations.append(Violation(path, 0, "文件不存在，无法检查 mass assignment。"))
            continue

        module = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))

        for node in ast.walk(module):
            if not isinstance(node, ast.ClassDef):
                continue
            if not any(_is_model_serializer_base(base) for base in node.bases):
                continue

            meta = _find_meta_class(node)
            if meta is None:
                notes.append(f"{node.name}: 未找到 Meta 类，无法静态解析 fields，请人工复核。")
                continue

            fields_assign = _find_assignment(meta, "fields")
            if fields_assign is None:
                notes.append(f"{node.name}: Meta 未声明 fields，无法静态解析，请人工复核。")
                continue

            field_values = _extract_string_values(fields_assign.value)
            if field_values is None:
                notes.append(f"{node.name}: Meta.fields 非字面量常量，无法静态解析，请人工复核。")
                continue

            for value in field_values:
                if value not in FORBIDDEN_FIELD_NAMES:
                    continue
                reason = (
                    "Meta.fields 不得使用 \"__all__\"，必须显式声明字段白名单。"
                    if value == "__all__"
                    else "Meta.fields 不得包含归属字段 \"owner\"，归属只能由服务端写入。"
                )
                violations.append(Violation(path, fields_assign.lineno, f"{node.name}: {reason}"))

    return violations, notes


def check_throttling() -> tuple[list[Violation], list[str]]:
    """检查全局限流配置与登录端点 scoped 限流，返回（违规列表，提示列表）。"""
    violations: list[Violation] = []
    notes: list[str] = []

    if not BASE_SETTINGS_PATH.is_file():
        return [Violation(BASE_SETTINGS_PATH, 0, "settings/base.py 不存在，无法检查限流配置。")], notes

    base_text = BASE_SETTINGS_PATH.read_text(encoding="utf-8")
    for required in ('"DEFAULT_THROTTLE_CLASSES"', '"DEFAULT_THROTTLE_RATES"'):
        if required not in base_text:
            violations.append(
                Violation(BASE_SETTINGS_PATH, 0, f"REST_FRAMEWORK 缺少 {required} 限流配置。"),
            )

    if not AUTH_VIEWS_PATH.is_file():
        violations.append(Violation(AUTH_VIEWS_PATH, 0, "auth_views.py 不存在，无法检查登录限流。"))
        return violations, notes

    module = ast.parse(AUTH_VIEWS_PATH.read_text(encoding="utf-8"), filename=str(AUTH_VIEWS_PATH))
    login_view = next(
        (node for node in ast.walk(module) if isinstance(node, ast.ClassDef) and node.name == "LoginView"),
        None,
    )
    if login_view is None:
        violations.append(Violation(AUTH_VIEWS_PATH, 0, "未找到 LoginView 类，无法检查登录限流。"))
        return violations, notes

    scope_assign = _find_assignment(login_view, "throttle_scope")
    if scope_assign is None:
        violations.append(
            Violation(AUTH_VIEWS_PATH, login_view.lineno, "LoginView 缺少 throttle_scope 赋值，登录端点未限流。"),
        )
        return violations, notes

    scope_value = scope_assign.value
    scope_ok = (
        isinstance(scope_value, ast.Constant)
        and isinstance(scope_value.value, str)
        and "login" in scope_value.value
    )
    if not scope_ok:
        violations.append(
            Violation(AUTH_VIEWS_PATH, scope_assign.lineno, "LoginView.throttle_scope 未指向包含 \"login\" 的作用域。"),
        )

    return violations, notes


def _iter_frontend_sources(root: Path) -> Iterator[Path]:
    """递归遍历前端源码，跳过构建产物与依赖目录。"""
    for path in sorted(root.rglob("*")):
        if not path.is_file():
            continue
        if path.suffix not in FRONTEND_SUFFIXES:
            continue
        if any(part in SKIP_DIR_NAMES for part in path.relative_to(root).parts):
            continue
        yield path


def check_dangerous_html() -> tuple[list[Violation], list[str]]:
    """检查前端源码中的危险 HTML 渲染用法，返回（违规列表，提示列表）。"""
    violations: list[Violation] = []
    notes: list[str] = []

    if not FRONTEND_SRC_DIR.is_dir():
        return [Violation(FRONTEND_SRC_DIR, 0, "前端 src 目录不存在，无法检查危险 HTML 渲染。")], notes

    for path in _iter_frontend_sources(FRONTEND_SRC_DIR):
        for line_no, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
            match = DANGEROUS_HTML_PATTERN.search(line)
            if match is None:
                continue
            violations.append(
                Violation(path, line_no, f"发现危险 HTML 渲染 API「{match.group(0)}」：{line.strip()}"),
            )

    return violations, notes


@dataclass(frozen=True)
class Check:
    """一项检查的名称与执行函数。"""

    name: str
    scope: str
    runner: object


CHECKS = (
    Check(name="mass assignment（后端序列化器）", scope="backend", runner=check_mass_assignment),
    Check(name="限流配置（后端 DRF）", scope="backend", runner=check_throttling),
    Check(name="危险 HTML 渲染（前端）", scope="frontend", runner=check_dangerous_html),
)


def _selected_checks(scope: str) -> Iterable[Check]:
    """按 scope 过滤需要执行的检查项。"""
    if scope == "all":
        return CHECKS
    return tuple(check for check in CHECKS if check.scope == scope)


def main(argv: list[str] | None = None) -> int:
    """解析参数并执行检查，返回进程退出码。"""
    parser = argparse.ArgumentParser(description="仓库安全约定静态检查。")
    parser.add_argument(
        "--scope",
        choices=("backend", "frontend", "all"),
        default="all",
        help="检查范围，默认 all。",
    )
    args = parser.parse_args(argv)

    total_violations = 0
    for check in _selected_checks(args.scope):
        violations, notes = check.runner()  # type: ignore[operator]
        print(f"\n== {check.name} ==")
        if violations:
            total_violations += len(violations)
            for violation in violations:
                print(f"  ✗ {violation.render()}")
        else:
            print("  ✓ 通过")
        for note in notes:
            print(f"  ! {note}")

    if total_violations:
        print(f"\n❌ 安全检查失败：共 {total_violations} 项违规。")
        return 1

    print("\n✅ 安全检查全部通过。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
