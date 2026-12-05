"""便签读写/转待办/重排序列化器。

便签写操作接收 ``tag_ids`` 主键列表，读操作返回标签摘要数组；
转待办请求体与响应体也在此声明，便于前端一次请求完成转换并刷新两侧数据。
"""

from __future__ import annotations

from typing import Any

from rest_framework import serializers

from stickynotes.models.sticky_note import STICKY_NOTE_COLOR_CHOICES, StickyNote
from tags.serializers import TagRelatedFieldsMixin
from toolkit.models.todo import TODO_PRIORITY_CHOICES, TODO_STATUS_CHOICES

# 临时依赖：待办模型与序列化器仍留在 toolkit，待办拆分阶段再改为 todos.serializers。
from toolkit.serializers import TodoSerializer


class StickyNoteSerializer(TagRelatedFieldsMixin, serializers.ModelSerializer[StickyNote]):
    """便签的读写序列化器。

    写操作接收 ``tag_ids`` 主键列表，读操作返回 ``tags`` 摘要数组；
    底色必须落在受控色板内，``position`` 与时间戳一律由服务端维护，
    因此客户端即使传入也会被忽略。
    """

    # 显式声明底色字段：受控色板由后端统一定义，非法取值给出中文提示。
    # 未传时沿用模型默认色，故声明为可选，避免新建便签被强制要求带底色。
    color = serializers.ChoiceField(
        choices=STICKY_NOTE_COLOR_CHOICES,
        required=False,
        error_messages={"invalid_choice": "底色不在受控色板内，请选择允许的颜色值。"},
    )

    class Meta:
        """序列化器配置：暴露字段与只读约束。"""

        model = StickyNote
        fields = (
            "id",
            "title",
            "content",
            "color",
            "is_pinned",
            "is_archived",
            "position",
            "tags",
            "tag_ids",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("id", "position", "created_at", "updated_at")


class StickyNoteConvertToTodoSerializer(serializers.Serializer[Any]):
    """便签转待办的请求体。

    三个字段均可选：缺省时沿用待办模型的默认状态与优先级，
    截止时间按 ISO 8601 解析，非法取值返回中文字段错误。
    """

    due_at = serializers.DateTimeField(
        required=False,
        error_messages={"invalid": "截止时间格式不正确，请使用 ISO 8601 格式。"},
    )
    priority = serializers.ChoiceField(
        choices=TODO_PRIORITY_CHOICES,
        required=False,
        error_messages={"invalid_choice": "优先级不在允许范围内。"},
    )
    status = serializers.ChoiceField(
        choices=TODO_STATUS_CHOICES,
        required=False,
        error_messages={"invalid_choice": "状态不在允许范围内。"},
    )


class StickyNoteConvertToTodoResultSerializer(serializers.Serializer[Any]):
    """便签转待办的响应体：原便签与新待办的完整序列化结果。

    便于前端在同一个响应里刷新便签卡片状态并插入新待办，不必再发两次读请求。
    """

    sticky_note = StickyNoteSerializer(read_only=True)
    todo = TodoSerializer(read_only=True)


class StickyNoteReorderSerializer(serializers.Serializer[Any]):
    """便签重排的请求体：``ordered_ids`` 为全量便签主键的有序列表。"""

    ordered_ids = serializers.ListField(
        child=serializers.IntegerField(error_messages={"invalid": "便签 ID 必须是整数。"}),
        allow_empty=False,
        error_messages={
            "required": "请提供 ordered_ids。",
            "not_a_list": "ordered_ids 必须是整数列表。",
            "empty": "ordered_ids 不能为空。",
        },
    )
