"""首页聚合与全局搜索应用配置，纯只读聚合、无模型。"""

from django.apps import AppConfig


class DashboardConfig(AppConfig):
    """首页聚合与全局搜索应用配置，纯只读聚合、无模型。"""

    default_auto_field = "django.db.models.BigAutoField"
    name = "dashboard"
