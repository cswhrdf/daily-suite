"""toolkit 应用的 Django 应用配置。"""

from django.apps import AppConfig
from django.core.checks import register

from config.env_checks import run_env_checks


class ToolkitConfig(AppConfig):
    """daily-suite 业务应用的装载入口。

    业务模型、序列化器与视图均放在本应用内，按功能模块拆分文件。
    """

    default_auto_field = "django.db.models.BigAutoField"
    name = "toolkit"

    def ready(self) -> None:
        """应用装载完成时注册启动期环境自检。

        检查只在 ``DEBUG=True`` 时真正连接数据库与缓存（见 ``config.env_checks``），
        因此注册本身不会给测试与生产环境引入额外外部依赖。
        """
        register(run_env_checks)
