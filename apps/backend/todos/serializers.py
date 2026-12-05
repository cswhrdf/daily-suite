"""待办应用的序列化器模块。

写操作接收扁平的主键列表（如 ``tag_ids``），读操作返回嵌套摘要，
使前端在列表页可直接渲染标签胶囊，无需为每个实体补一次标签查询。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from dateutil.rrule import rrulestr
from rest_framework import serializers

from tags.serializers import TagRelatedFieldsMixin
from todos.models.todo import (
    TODO_PRIORITY_CHOICES,
    TODO_STATUS_CHOICES,
    TODO_STATUS_PENDING,
    Todo,
)
from todos.services.todo_state import derive_completed_at, status_transition

if TYPE_CHECKING:
    from django.contrib.auth.models import User


def ensure_one_level_parent(todo: Todo | None, parent: Todo | None) -> None:
    """校验一层子任务约束，违反时抛出中文字段错误。

    规则有两条：父任务本身不得再有父任务（只允许一层）；已有子任务的待办
    不得再挂到其他待办下面。序列化器在字段校验阶段调用本函数，视图在更新与
    移动时再兜底调用一次，避免绕过序列化器的写入路径破坏层级。
    """
    if parent is None:
        return
    if parent.parent_id is not None:
        msg = "父任务本身不能再有父任务，仅支持一层子任务。"
        raise serializers.ValidationError(msg)
    if todo is not None and todo.subtasks.exists():
        msg = "该待办已有子任务，不能再作为其他待办的任务。"
        raise serializers.ValidationError(msg)


class TodoSerializer(TagRelatedFieldsMixin, serializers.ModelSerializer[Todo]):
    """待办读写序列化器。

    写操作接收 ``tag_ids`` 主键列表与 ``parent_id`` 父任务主键，读操作返回
    ``tags`` 摘要数组与 ``parent_id``；``position``、来源便签、完成时间与时间戳
    由服务端维护，客户端传入一律忽略。``rrule`` 非空即重复任务，此时 ``starts_at``
    与 ``due_at`` 共同构成时间段；``rrule`` 为空即单次任务，只有 ``due_at``。
    """

    status = serializers.ChoiceField(
        choices=TODO_STATUS_CHOICES,
        required=False,
        error_messages={"invalid_choice": "状态不在允许范围内。"},
    )
    priority = serializers.ChoiceField(
        choices=TODO_PRIORITY_CHOICES,
        required=False,
        error_messages={"invalid_choice": "优先级不在允许范围内。"},
    )
    # 重复规则以 RRULE 文本提交，前端只选预设模板，语法由后端解析校验。
    rrule = serializers.CharField(
        required=False,
        allow_blank=True,
        max_length=500,
        error_messages={"max_length": "重复规则最多 500 个字符。"},
    )
    # 时间段起点只对重复任务有意义，格式错误时给出中文提示。
    starts_at = serializers.DateTimeField(
        required=False,
        allow_null=True,
        error_messages={"invalid": "开始时间格式不正确，请使用 ISO 8601 格式。"},
    )
    # 父任务对外统一用 ``parent_id`` 表达，既能写入也能读出，避免暴露嵌套模型字段名。
    parent_id = serializers.PrimaryKeyRelatedField(
        source="parent",
        queryset=Todo.objects.all(),
        required=False,
        allow_null=True,
        error_messages={"does_not_exist": "父任务不存在。"},
    )
    # 来源便签由服务端在便签转待办时写入，对外只读且只暴露主键。
    # 模型为 ``SET_NULL``，来源便签删除后该字段为 null，故标注可空。
    source_sticky_note_id: serializers.PrimaryKeyRelatedField[Todo] = (
        serializers.PrimaryKeyRelatedField(
            source="source_sticky_note",
            read_only=True,
            allow_null=True,
        )
    )

    class Meta:
        """序列化器配置：暴露字段与只读约束。"""

        model = Todo
        fields = (
            "id",
            "title",
            "description",
            "status",
            "priority",
            "due_at",
            "starts_at",
            "rrule",
            "position",
            "parent_id",
            "source_sticky_note_id",
            "completed_at",
            "tags",
            "tag_ids",
            "created_at",
            "updated_at",
        )
        read_only_fields = (
            "id",
            "position",
            "completed_at",
            "created_at",
            "updated_at",
        )

    def validate_parent_id(self, value: Todo | None) -> Todo | None:
        """只允许把待办挂到当前用户自己的一层父任务下面。"""
        if value is None:
            return None
        owner: User = self.context["request"].user
        if value.owner_id != owner.pk:
            msg = "只能关联当前用户自己的待办。"
            raise serializers.ValidationError(msg)
        ensure_one_level_parent(self.instance, value)
        return value

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        """校验单次与重复任务各自的时间字段约束。

        ``rrule`` 非空即重复任务：规则必须是 ``dateutil`` 能解析的 RRULE，且必须
        同时提供 ``starts_at`` 与 ``due_at`` 组成时间段；``rrule`` 为空即单次任务，
        只允许有 ``due_at``，携带 ``starts_at`` 会被拒绝，避免两种语义混用。
        部分更新只带一个字段时，未出现在请求里的字段沿用实例上的现值。
        """
        instance = self.instance
        rule_value: str = attrs.get("rrule", getattr(instance, "rrule", ""))
        starts_at = attrs.get("starts_at", getattr(instance, "starts_at", None))
        due_at = attrs.get("due_at", getattr(instance, "due_at", None))
        if not rule_value:
            if starts_at is not None:
                msg = "单次任务不需要开始时间，请先设置重复规则。"
                raise serializers.ValidationError({"starts_at": msg})
            return attrs
        try:
            rrulestr(rule_value)
        except ValueError as exc:
            msg = "重复规则无法解析，请检查 RRULE 语法。"
            raise serializers.ValidationError({"rrule": msg}) from exc
        if starts_at is None:
            msg = "重复任务必须设置开始时间。"
            raise serializers.ValidationError({"starts_at": msg})
        if due_at is None:
            msg = "重复任务必须设置截止时间。"
            raise serializers.ValidationError({"due_at": msg})
        return attrs

    def create(self, validated_data: dict[str, Any]) -> Todo:
        """创建待办，并按状态补齐完成时间。"""
        status_value = validated_data.get("status", TODO_STATUS_PENDING)
        validated_data["completed_at"] = derive_completed_at(status_value)
        return super().create(validated_data)

    def update(self, instance: Todo, validated_data: dict[str, Any]) -> Todo:
        """更新待办；状态变化时同步完成时间，重复任务完成后滚动到下一次。

        单次任务沿用「状态派生完成时间」：进入已完成记录当前时间，离开已完成清空。
        重复任务的「完成」理解为「完成本次实例」：完成时间记录本次时刻、状态回到
        待处理，整段时间段按规则平移到下一次；规则已无下一次时按普通任务完成，
        停在已完成状态。派生规则与视图的移动动作共用
        :func:`todos.services.todo_state.status_transition`。
        """
        if "status" in validated_data:
            # 同一次请求可能同时改动时间段，滚动基于改动后的值计算；
            # 起止时间的必填性已由 ``validate`` 保证。
            validated_data.update(
                status_transition(
                    validated_data["status"],
                    rule_value=validated_data.get("rrule", instance.rrule),
                    starts_at=validated_data.get("starts_at", instance.starts_at),
                    due_at=validated_data.get("due_at", instance.due_at),
                ),
            )
        return super().update(instance, validated_data)


class TodoMoveSerializer(serializers.Serializer[Any]):
    """待办移动的请求体：目标状态与该状态列下全部待办主键的有序列表。"""

    status = serializers.ChoiceField(
        choices=TODO_STATUS_CHOICES,
        error_messages={
            "invalid_choice": "状态不在允许范围内。",
            "required": "请提供目标状态。",
        },
    )
    ordered_ids = serializers.ListField(
        child=serializers.IntegerField(error_messages={"invalid": "待办 ID 必须是整数。"}),
        allow_empty=False,
        error_messages={
            "required": "请提供 ordered_ids。",
            "not_a_list": "ordered_ids 必须是整数列表。",
            "empty": "ordered_ids 不能为空。",
        },
    )
