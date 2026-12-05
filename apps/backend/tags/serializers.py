"""标签读写与摘要序列化器及标签关联字段混入，供各业务实体复用。"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from rest_framework import serializers

from tags.models.tag import TAG_COLOR_CHOICES, Tag

if TYPE_CHECKING:
    from django.contrib.auth.models import User


def _ensure_own_tags(tags: list[Tag], owner: User) -> list[Tag]:
    """校验待关联的标签全部属于当前用户。

    ``tag_ids`` 的查询集是全局标签，跨用户主键同样能通过存在性校验，
    因此必须在字段校验阶段按归属再拦一次，避免把他人标签挂到自己的实体上。
    """
    if any(tag.owner_id != owner.pk for tag in tags):
        msg = "只能关联当前用户自己的标签。"
        raise serializers.ValidationError(msg)
    return tags


class TagSummarySerializer(serializers.ModelSerializer[Tag]):
    """标签摘要序列化器。

    只暴露前端渲染标签胶囊所需的三个字段，挂在业务实体的读取结果里，
    避免读接口把整个标签对象（含时间戳）一并返回。
    """

    class Meta:
        """序列化器配置：三个字段全部只读。"""

        model = Tag
        fields = ("id", "name", "color")
        read_only_fields = ("id", "name", "color")


class TagSerializer(serializers.ModelSerializer[Tag]):
    """全局标签的读写序列化器。

    名称唯一性只在当前用户范围内校验，跨用户可重名；
    颜色必须落在受控色板内，非法取值返回中文字段错误。
    """

    # 显式声明颜色字段，把受控色板与前端的取值保持一致，并对非法值给出中文提示。
    color = serializers.ChoiceField(
        choices=TAG_COLOR_CHOICES,
        error_messages={
            "invalid_choice": "颜色不在受控色板内，请选择允许的颜色值。",
            "required": "请选择颜色。",
        },
    )
    # 显式声明名称字段，以便空值与缺失都返回中文提示。
    name = serializers.CharField(
        max_length=50,
        error_messages={
            "blank": "名称不能为空。",
            "required": "请输入名称。",
        },
    )

    class Meta:
        """序列化器配置：暴露字段与只读约束。"""

        model = Tag
        fields = ("id", "name", "color", "created_at", "updated_at")
        read_only_fields = ("id", "created_at", "updated_at")

    def validate_name(self, value: str) -> str:
        """校验同一用户名下的标签名称唯一。

        ``owner`` 不在序列化字段里，故不能依赖 ``UniqueTogetherValidator``，
        这里按请求用户显式查询；更新时排除自身，允许保持原名不变。
        """
        owner = self.context["request"].user
        queryset = Tag.objects.filter(owner=owner, name=value)
        if self.instance is not None:
            queryset = queryset.exclude(pk=self.instance.pk)
        if queryset.exists():
            msg = "当前用户下已存在同名标签。"
            raise serializers.ValidationError(msg)
        return value


class TagRelatedFieldsMixin(serializers.Serializer[Any]):
    """标签关联字段的共用声明。

    便签、待办、日程三个序列化器都以 ``tag_ids`` 接收标签主键列表、以 ``tags``
    返回标签摘要，并在写入前按归属校验标签；三者的字段声明与错误文案完全一致，
    收敛到本混入类后，各序列化器只需在 ``Meta.fields`` 中按原位列出这两个字段。

    本类必须继承 ``Serializer`` 而非纯 ``object``：DRF 的序列化器元类只从带
    ``_declared_fields`` 的基类收集声明字段，纯混入类的字段会被静默丢弃，
    最终报成「字段名不是模型字段」。
    """

    # 写入用扁平主键列表，读出用嵌套摘要：两者共用 ``tags`` 关联，但方向互斥。
    tag_ids = serializers.PrimaryKeyRelatedField(
        many=True,
        queryset=Tag.objects.all(),
        write_only=True,
        source="tags",
        allow_empty=True,
        required=False,
        error_messages={"does_not_exist": "标签不存在。"},
    )
    tags = TagSummarySerializer(many=True, read_only=True)

    def validate_tag_ids(self, value: list[Tag]) -> list[Tag]:
        """只允许关联当前用户自己的标签。"""
        owner = self.context["request"].user
        return _ensure_own_tags(value, owner)
