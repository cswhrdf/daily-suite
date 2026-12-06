"""plugins 应用的序列化器模块。

本模块只保留插件定义（全局注册表）的只读序列化器；插件开关配置的读写序列化器
依赖 ``Folder`` / ``Note`` 的作用域校验，随笔记域迁入 :mod:`notes.serializers`。
"""

from __future__ import annotations

from rest_framework import serializers

from plugins.models.plugin import PluginDefinition


class PluginDefinitionSerializer(serializers.ModelSerializer[PluginDefinition]):
    """插件定义的只读序列化器。

    注册表由开发者维护，属于全局系统级数据，不区分用户且条目数量少，
    因此列表接口不分页；``config_schema`` 可选，用于描述插件自身的配置结构。
    """

    # 显式声明全部字段为只读：注册表只能由开发者维护，接口不接受任何写入。
    key = serializers.CharField(read_only=True)
    name = serializers.CharField(read_only=True)
    description = serializers.CharField(read_only=True)
    default_enabled = serializers.BooleanField(read_only=True)
    config_schema = serializers.DictField(read_only=True, allow_null=True)

    class Meta:
        """序列化器配置：七个字段全部只读。"""

        model = PluginDefinition
        fields = ("id", "key", "name", "description", "default_enabled", "config_schema")
        read_only_fields = ("id",)
