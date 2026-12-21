"""插件注册表与插件开关配置模型模块。

``PluginDefinition`` 是系统级全局注册表：由开发者维护、不归属任何用户，``key``
全局唯一。``PluginConfig`` 保存单个用户在某作用域下对某个插件的三态开关：
``inherit`` 表示继承上层，``enabled``/``disabled`` 表示强制开启/关闭。配置不建
外键到插件定义，避免注册表条目调整时级联改动用户数据，插件键的有效性由写入入口
校验。
"""

from __future__ import annotations

from typing import TypedDict

from django.db import models
from django.db.models import Q

from core.models.base import OwnedModel, owner_field

# 作用域类型：用户级、文件夹级、笔记级，解析开关时按「笔记 → 文件夹链 → 用户」
# 由近及远覆盖。
SCOPE_TYPE_USER = "user"
SCOPE_TYPE_FOLDER = "folder"
SCOPE_TYPE_NOTE = "note"
SCOPE_TYPE_CHOICES: tuple[tuple[str, str], ...] = (
    (SCOPE_TYPE_USER, "用户作用域"),
    (SCOPE_TYPE_FOLDER, "文件夹作用域"),
    (SCOPE_TYPE_NOTE, "笔记作用域"),
)

# 三态开关：默认继承上层，只有显式开启/关闭才会终止逐层覆盖。
PLUGIN_CONFIG_STATE_INHERIT = "inherit"
PLUGIN_CONFIG_STATE_ENABLED = "enabled"
PLUGIN_CONFIG_STATE_DISABLED = "disabled"
PLUGIN_CONFIG_STATE_CHOICES: tuple[tuple[str, str], ...] = (
    (PLUGIN_CONFIG_STATE_INHERIT, "继承上层"),
    (PLUGIN_CONFIG_STATE_ENABLED, "强制开启"),
    (PLUGIN_CONFIG_STATE_DISABLED, "强制关闭"),
)


class SeedPluginDefinition(TypedDict):
    """系统内置插件定义的字段结构。

    作为 ``SEED_PLUGIN_DEFINITIONS`` 的元素类型，让种入逻辑里的字段名与取值类型
    在静态检查阶段即可校验。
    """

    key: str
    name: str
    default_enabled: bool
    description: str


# 系统内置插件：由 ``post_migrate`` 信号幂等种入注册表，是种子数据的唯一事实来源。
# 调整条目直接改这里即可，无需再新增数据迁移。
SEED_PLUGIN_DEFINITIONS: tuple[SeedPluginDefinition, ...] = (
    {
        "key": "math_katex",
        "name": "数学公式渲染",
        "default_enabled": True,
        "description": "用 KaTeX 渲染 $...$ 与 $$...$$ 数学公式。",
    },
    {
        "key": "mermaid",
        "name": "Mermaid 图表",
        "default_enabled": False,
        "description": "用 Mermaid 渲染 ```mermaid 代码块图表。",
    },
    {
        "key": "html_style",
        "name": "HTML 样式增强",
        "default_enabled": False,
        "description": "允许在笔记中使用受控 class 的结构化 HTML 与受限 CSS 样式。",
    },
)


class PluginDefinition(models.Model):
    """系统级插件注册表条目。

    不继承时间戳基类也不挂 ``owner``：注册表是全局静态数据，读写接口不面向终端
    用户维护。``config_schema`` 可选，用于描述插件自身的配置结构。
    """

    key = models.CharField(max_length=100, unique=True, verbose_name="插件标识")
    name = models.CharField(max_length=200, verbose_name="名称")
    description = models.TextField(blank=True, default="", verbose_name="描述")
    default_enabled = models.BooleanField(default=False, verbose_name="默认开启")
    config_schema = models.JSONField(null=True, blank=True, verbose_name="配置结构")

    class Meta:
        """模型元信息：注册表条目数量少，读取时按插件标识稳定排序。"""

        # 显式命名数据库表：表名不再随 app label 变化而漂移（Django 推荐做法）。
        db_table = "plugins_plugindefinition"
        verbose_name = "插件定义"
        verbose_name_plural = "插件定义"
        ordering = ("key",)

    def __str__(self) -> str:
        """返回插件名称，便于在 admin 与日志中辨认。"""
        return self.name


class PluginConfig(OwnedModel):
    """用户在某作用域下对某个插件的三态开关配置。

    同一用户下「插件键 + 作用域类型 + 作用域主键」唯一。用户级配置的
    ``scope_id`` 恒为空，而 PostgreSQL 的唯一约束默认把 NULL 视为互不相等，
    因此拆成两段条件唯一约束：用户级只比对前三列，其余作用域再带上 ``scope_id``。
    """

    owner = owner_field(related_name="plugin_configs")
    plugin_key = models.CharField(max_length=100, verbose_name="插件标识")
    scope_type = models.CharField(
        max_length=20,
        choices=SCOPE_TYPE_CHOICES,
        verbose_name="作用域类型",
    )
    scope_id = models.PositiveIntegerField(null=True, blank=True, verbose_name="作用域主键")
    state = models.CharField(
        max_length=20,
        choices=PLUGIN_CONFIG_STATE_CHOICES,
        default=PLUGIN_CONFIG_STATE_INHERIT,
        verbose_name="开关状态",
    )

    class Meta:
        """模型元信息：按作用域拆两段条件唯一约束，兼容用户级空 ``scope_id``。"""

        # 显式命名数据库表：表名不再随 app label 变化而漂移（Django 推荐做法）。
        db_table = "plugins_pluginconfig"
        verbose_name = "插件开关配置"
        verbose_name_plural = "插件开关配置"
        # PostgreSQL 的约束名在同一 schema 内全局唯一：旧表 ``toolkit_pluginconfig``
        # 与新表 ``plugins_pluginconfig`` 在迁移图中共存时沿用旧名会冲突，故改用新
        # 应用名前缀。
        constraints = (
            models.UniqueConstraint(
                fields=("owner", "plugin_key", "scope_type"),
                condition=Q(scope_type=SCOPE_TYPE_USER),
                name="plugins_plugin_cfg_user_uniq",
            ),
            models.UniqueConstraint(
                fields=("owner", "plugin_key", "scope_type", "scope_id"),
                condition=~Q(scope_type=SCOPE_TYPE_USER),
                name="plugins_plugin_cfg_scope_uniq",
            ),
        )

    def __str__(self) -> str:
        """返回「插件键@作用域」形式，便于在 admin 与日志中辨认。"""
        return f"{self.plugin_key}@{self.scope_type}"
