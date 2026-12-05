"""toolkit 应用的序列化器模块。

插件序列化器集中在此；文件夹与笔记的序列化器已随模型迁入 :mod:`notes.serializers`。
写操作接收扁平的主键列表（如 ``tag_ids``），读操作返回嵌套摘要，
使前端在列表页可直接渲染标签胶囊，无需为每个实体补一次标签查询。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from rest_framework import serializers

from notes.models.folder import Folder
from notes.models.note import Note
from toolkit.models.plugin import (
    PLUGIN_CONFIG_STATE_CHOICES,
    SCOPE_TYPE_CHOICES,
    SCOPE_TYPE_FOLDER,
    SCOPE_TYPE_NOTE,
    SCOPE_TYPE_USER,
    PluginConfig,
    PluginDefinition,
)

if TYPE_CHECKING:
    from django.contrib.auth.models import User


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


class PluginConfigSerializer(serializers.ModelSerializer[PluginConfig]):
    """插件开关配置的只读序列化器。

    同一用户下，``plugin_key`` + ``scope_type`` + ``scope_id`` 组合唯一，
    即每个作用域对每个插件只有一条记录；``scope_type=user`` 时 ``scope_id`` 为空，
    其余作用域填写对应实体主键。
    """

    plugin_key = serializers.CharField(read_only=True)
    scope_type = serializers.ChoiceField(choices=SCOPE_TYPE_CHOICES, read_only=True)
    scope_id = serializers.IntegerField(read_only=True, allow_null=True)
    state = serializers.ChoiceField(choices=PLUGIN_CONFIG_STATE_CHOICES, read_only=True)

    class Meta:
        """序列化器配置：写入统一走整作用域覆盖接口，本序列化器只负责读出。"""

        model = PluginConfig
        fields = ("id", "plugin_key", "scope_type", "scope_id", "state", "created_at", "updated_at")
        read_only_fields = ("id", "created_at", "updated_at")


class PluginConfigQuerySerializer(serializers.Serializer[Any]):
    """插件配置列表的查询参数：作用域类型、作用域主键与插件键都可选。"""

    plugin_key = serializers.CharField(
        required=False,
        help_text="按插件键过滤。",
    )
    scope_type = serializers.ChoiceField(
        choices=SCOPE_TYPE_CHOICES,
        required=False,
        help_text="按作用域类型过滤。",
        error_messages={"invalid_choice": "作用域类型不在允许范围内。"},
    )
    scope_id = serializers.IntegerField(
        required=False,
        help_text="按作用域主键过滤；``scope_type=user`` 时为空。",
        error_messages={"invalid": "作用域主键必须是整数。"},
    )


class PluginConfigStateInputSerializer(serializers.Serializer[Any]):
    """单个插件的开关取值：``plugin_key`` 标识插件，``state`` 是它在目标作用域下的开关。"""

    plugin_key = serializers.CharField(
        error_messages={
            "required": "请提供插件键。",
            "blank": "插件键不能为空。",
        },
    )
    state = serializers.ChoiceField(
        choices=PLUGIN_CONFIG_STATE_CHOICES,
        error_messages={"invalid_choice": "开关状态不在允许范围内。"},
    )


# 非用户级作用域 → 校验归属所需模型；用户级作用域没有作用域主键，故不在表中。
_SCOPE_MODELS: dict[str, type[Folder | Note]] = {
    SCOPE_TYPE_FOLDER: Folder,
    SCOPE_TYPE_NOTE: Note,
}

# 错误文案里使用的中文作用域名，与上面两张表的键保持一致。
_SCOPE_LABELS: dict[str, str] = {
    SCOPE_TYPE_FOLDER: "文件夹",
    SCOPE_TYPE_NOTE: "笔记",
}


class PluginConfigBulkUpdateSerializer(serializers.Serializer[Any]):
    """批量更新单个作用域插件开关的请求体。

    ``configs`` 是该作用域的完整快照，服务端据此整作用域覆盖式写入，
    而不是与已有记录做增量合并；``scope_type=user`` 时 ``scope_id`` 为空。
    """

    scope_type = serializers.ChoiceField(
        choices=SCOPE_TYPE_CHOICES,
        error_messages={"invalid_choice": "作用域类型不在允许范围内。"},
    )
    scope_id = serializers.IntegerField(
        required=False,
        allow_null=True,
        error_messages={"invalid": "作用域主键必须是整数。"},
    )
    configs = PluginConfigStateInputSerializer(many=True)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        """校验作用域主键的必填性与归属，并确认插件键都是注册表中的有效条目。

        用户级作用域没有作用域主键，传入即报错；文件夹/笔记作用域必须提供
        属于当前用户的主键，他人或不存在的记录统一按「不存在」处理，避免借
        错误文案探测他人数据是否存在。
        """
        scope_type: str = attrs["scope_type"]
        scope_id: int | None = attrs.get("scope_id")
        if scope_type == SCOPE_TYPE_USER:
            if scope_id is not None:
                msg = "用户作用域不需要作用域主键。"
                raise serializers.ValidationError({"scope_id": msg})
        else:
            if scope_id is None:
                msg = "该作用域必须提供作用域主键。"
                raise serializers.ValidationError({"scope_id": msg})
            self._ensure_scope_owned(scope_type, scope_id)
        self._ensure_plugin_keys(attrs["configs"])
        return attrs

    def _ensure_scope_owned(self, scope_type: str, scope_id: int) -> None:
        """确认作用域主键指向当前用户自己的文件夹或笔记。"""
        model = _SCOPE_MODELS[scope_type]
        owner: User = self.context["request"].user
        if not model.objects.filter(pk=scope_id, owner=owner).exists():
            msg = f"作用域主键对应的{_SCOPE_LABELS[scope_type]}不存在。"
            raise serializers.ValidationError({"scope_id": msg})

    def _ensure_plugin_keys(self, configs: list[dict[str, Any]]) -> None:
        """确认 ``configs`` 中的插件键不重复且都已注册。"""
        keys = [item["plugin_key"] for item in configs]
        if len(set(keys)) != len(keys):
            msg = "configs 中的插件键不能重复。"
            raise serializers.ValidationError({"configs": [msg]})
        known = set(PluginDefinition.objects.filter(key__in=keys).values_list("key", flat=True))
        unknown = [key for key in keys if key not in known]
        if unknown:
            msg = f"插件不存在：{'、'.join(unknown)}。"
            raise serializers.ValidationError({"configs": [msg]})
