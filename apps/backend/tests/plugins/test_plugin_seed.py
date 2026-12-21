"""插件定义种子逻辑（``post_migrate`` 信号处理器）的单元测试。

建库时 ``post_migrate`` 已把三条种子写入注册表，全局 autouse 夹具会在每个用例前
清空它们，因此这里可以从「空注册表」出发断言种入结果，保持确定性。
"""

from __future__ import annotations

import allure
import pytest

from plugins.apps import seed_plugin_definitions
from plugins.models.plugin import SEED_PLUGIN_DEFINITIONS, PluginDefinition

pytestmark = [
    allure.epic("笔记"),
    allure.feature("插件注册与开关"),
    allure.label("layer", "unit"),
    allure.severity(allure.severity_level.NORMAL),
]

# 期望种入的「插件键 →（名称，默认开启，描述）」映射，与常量逐字段对齐。
EXPECTED_PLUGINS = {
    "html_style": (
        "HTML 样式增强",
        False,
        "允许在笔记中使用受控 class 的结构化 HTML 与受限 CSS 样式。",
    ),
    "math_katex": (
        "数学公式渲染",
        True,
        "用 KaTeX 渲染 $...$ 与 $$...$$ 数学公式。",
    ),
    "mermaid": (
        "Mermaid 图表",
        False,
        "用 Mermaid 渲染 ```mermaid 代码块图表。",
    ),
}


@pytest.mark.django_db
def test_seed_inserts_three_plugin_definitions() -> None:
    seed_plugin_definitions(sender=None)

    rows = list(PluginDefinition.objects.order_by("key"))
    assert {
        row.key: (row.name, row.default_enabled, row.description) for row in rows
    } == EXPECTED_PLUGINS
    assert all(row.config_schema is None for row in rows)


@pytest.mark.django_db
def test_seed_is_idempotent() -> None:
    seed_plugin_definitions(sender=None)
    seed_plugin_definitions(sender=None)

    assert PluginDefinition.objects.count() == len(SEED_PLUGIN_DEFINITIONS)
    assert set(PluginDefinition.objects.values_list("key", flat=True)) == set(EXPECTED_PLUGINS)


@pytest.mark.django_db
def test_seed_restores_deleted_definition() -> None:
    seed_plugin_definitions(sender=None)
    PluginDefinition.objects.filter(key="mermaid").delete()

    seed_plugin_definitions(sender=None)

    assert PluginDefinition.objects.count() == 3
    restored = PluginDefinition.objects.get(key="mermaid")
    assert (restored.name, restored.default_enabled) == ("Mermaid 图表", False)


@pytest.mark.django_db
def test_seed_keeps_existing_rows_and_custom_entries() -> None:
    PluginDefinition.objects.create(key="math_katex", name="人工改名")
    PluginDefinition.objects.create(key="custom_plugin", name="自定义插件")

    seed_plugin_definitions(sender=None)

    # 已存在同键条目不被覆盖，人工追加的条目也不受影响。
    assert PluginDefinition.objects.get(key="math_katex").name == "人工改名"
    assert PluginDefinition.objects.filter(key="custom_plugin").exists()
    assert PluginDefinition.objects.count() == 4
