"""toolkit 应用的 Django 应用配置。"""

from django.apps import AppConfig
from django.db.models.signals import post_migrate


def seed_plugin_definitions(**kwargs: object) -> None:  # noqa: ARG001 - 信号处理器无需使用信号参数
    """幂等种入系统内置插件定义。

    作为 ``post_migrate`` 信号处理器，在每次迁移完成后按 ``SEED_PLUGIN_DEFINITIONS``
    逐条 ``get_or_create``，因此重复执行或注册表已有同键条目都不会产生副作用，也不会
    覆盖人工维护的内容。模型与常量在函数内导入：应用配置模块会在应用注册表就绪前被
    导入，此时顶层导入业务模型会触发 ``AppRegistryNotReady``。信号携带的参数本处理器
    无需使用，统一用 ``**kwargs`` 接收。
    """
    from toolkit.models.plugin import SEED_PLUGIN_DEFINITIONS, PluginDefinition  # noqa: PLC0415

    for item in SEED_PLUGIN_DEFINITIONS:
        PluginDefinition.objects.get_or_create(
            key=item["key"],
            defaults={
                "name": item["name"],
                "default_enabled": item["default_enabled"],
                "description": item["description"],
            },
        )


class ToolkitConfig(AppConfig):
    """daily-suite 业务应用的装载入口。

    业务模型、序列化器与视图均放在本应用内，按功能模块拆分文件。
    """

    default_auto_field = "django.db.models.BigAutoField"
    name = "toolkit"

    def ready(self) -> None:
        """应用装载完成时注册插件定义种子信号。

        种子信号以本应用配置为 ``sender``，仅在 toolkit 迁移完成后触发，
        ``dispatch_uid`` 保证重复装载也不会产生重复连接。
        """
        post_migrate.connect(
            seed_plugin_definitions,
            sender=self,
            dispatch_uid="toolkit.seed_plugin_definitions",
        )
