"""core 共享基础层的 Django 应用配置。"""

from django.apps import AppConfig
from django.core.checks import register

from config.env_checks import run_env_checks


class CoreConfig(AppConfig):
    """共享基础层应用配置，负责注册启动期环境自检。

    本应用不承载任何业务实体，只提供跨业务应用复用的抽象基类、视图基类、
    OpenAPI 声明工厂与服务；因此应用配置本身只把环境自检挂到启动检查链上。
    """

    default_auto_field = "django.db.models.BigAutoField"
    name = "core"

    def ready(self) -> None:
        """应用装载完成时注册启动期环境自检。

        环境自检只在 ``DEBUG=True`` 时真正连接数据库与缓存（见 ``config.env_checks``），
        因此注册本身不会给测试与生产环境引入额外外部依赖。
        """
        register(run_env_checks)
