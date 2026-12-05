"""笔记业务应用配置。"""

from django.apps import AppConfig


class NotesConfig(AppConfig):
    """笔记业务应用配置。

    本应用只提供文件夹与笔记模型、Markdown 索引服务与读写接口，
    不注册任何启动期信号，因此不重写 ``ready()``，保持应用装载过程无副作用。
    """

    default_auto_field = "django.db.models.BigAutoField"
    name = "notes"
