"""便签业务应用配置。"""

from django.apps import AppConfig


class StickyNotesConfig(AppConfig):
    """便签业务应用配置。

    本应用只提供便签模型与读写接口，不注册任何启动期信号，
    因此不重写 ``ready()``，保持应用装载过程无副作用。
    """

    default_auto_field = "django.db.models.BigAutoField"
    name = "stickynotes"
