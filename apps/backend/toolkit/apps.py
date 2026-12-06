"""toolkit 聚合层应用的 Django 应用配置。"""

from django.apps import AppConfig


class ToolkitConfig(AppConfig):
    """聚合层应用配置（dashboard/search 暂驻于此，阶段 8 迁出）。

    插件相关逻辑已迁入 ``plugins`` 与 ``notes``，本应用只剩首页聚合、全局搜索与
    中央路由，待阶段 8 整体迁出后删除。
    """

    default_auto_field = "django.db.models.BigAutoField"
    name = "toolkit"
