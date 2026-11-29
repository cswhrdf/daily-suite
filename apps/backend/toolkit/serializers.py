"""toolkit 应用的序列化器模块。

业务序列化器按功能模块分组，在各实体落地时逐个加入本模块；
写操作接收扁平的主键列表（如 ``tag_ids``），读操作返回嵌套摘要，
使前端在列表页可直接渲染标签胶囊，无需为每个实体补一次标签查询。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any, cast

from dateutil.rrule import rrulestr
from django.utils import timezone
from rest_framework import serializers

from toolkit.models.event import EVENT_COLOR_CHOICES, Event
from toolkit.models.sticky_note import STICKY_NOTE_COLOR_CHOICES, StickyNote
from toolkit.models.tag import TAG_COLOR_CHOICES, Tag
from toolkit.models.todo import (
    TODO_PRIORITY_CHOICES,
    TODO_STATUS_CHOICES,
    TODO_STATUS_DONE,
    TODO_STATUS_PENDING,
    Todo,
)

if TYPE_CHECKING:
    from datetime import datetime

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


def derive_completed_at(status_value: str) -> datetime | None:
    """按状态派生完成时间：进入已完成记录当前时间，其余状态清空。

    序列化器的创建、更新与视图的移动动作共用本函数，保证「状态 → 完成时间」
    只有一处派生规则：客户端传入的 ``completed_at`` 一律被忽略。
    """
    if status_value == TODO_STATUS_DONE:
        return timezone.now()
    return None


def next_recurring_window(
    rule_value: str,
    starts_at: datetime,
    due_at: datetime,
) -> tuple[datetime, datetime] | None:
    """按重复规则把整段时间段平移到下一次实例，规则用尽时返回 ``None``。

    参考时刻取「当前时间」与「本段时间段结束」两者中的较大者：任务长期无人处理、
    本段早已过期时直接跳到有效的下一次，而不是从过期时刻开始逐个补算。
    时间段长度保持不变，返回值依次为下一次的 ``starts_at`` 与 ``due_at``。
    序列化器的更新与视图的移动动作共用本函数，保证滚动规则只有一处实现。
    """
    duration = due_at - starts_at
    occurrences = rrulestr(rule_value, dtstart=starts_at)
    next_start: datetime | None = occurrences.after(max(timezone.now(), due_at))
    if next_start is None:
        return None
    return next_start, next_start + duration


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


class StickyNoteSerializer(serializers.ModelSerializer[StickyNote]):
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

    def validate_tag_ids(self, value: list[Tag]) -> list[Tag]:
        """只允许关联当前用户自己的标签。"""
        owner = self.context["request"].user
        return _ensure_own_tags(value, owner)


class TodoSerializer(serializers.ModelSerializer[Todo]):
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

    def validate_tag_ids(self, value: list[Tag]) -> list[Tag]:
        """只允许关联当前用户自己的标签。"""
        owner = self.context["request"].user
        return _ensure_own_tags(value, owner)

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
        """更新待办；重复任务被标记完成时滚动到下一次实例。

        单次任务沿用「状态派生完成时间」：进入已完成记录当前时间，离开已完成清空。
        重复任务的「完成」理解为「完成本次实例」：完成时间记录本次时刻、状态回到
        待处理，整段时间段按规则平移到下一次；规则已无下一次时按普通任务完成，
        停在已完成状态。
        """
        status_value: str | None = validated_data.get("status")
        rule_value: str = validated_data.get("rrule", instance.rrule)
        if status_value != TODO_STATUS_DONE or not rule_value:
            if "status" in validated_data:
                validated_data["completed_at"] = derive_completed_at(validated_data["status"])
            return super().update(instance, validated_data)

        # 同一次请求可能同时改动时间段，滚动基于改动后的值计算；
        # 起止时间的必填性已由 ``validate`` 保证，这里的 cast 仅用于收窄类型。
        starts_at = cast("datetime", validated_data.get("starts_at", instance.starts_at))
        due_at = cast("datetime", validated_data.get("due_at", instance.due_at))
        window = next_recurring_window(rule_value, starts_at, due_at)
        validated_data["completed_at"] = timezone.now()
        if window is not None:
            validated_data["starts_at"], validated_data["due_at"] = window
            validated_data["status"] = TODO_STATUS_PENDING
        return super().update(instance, validated_data)


class OffsetDateTimeField(serializers.DateTimeField):
    """以带显式时区偏移的 ISO 8601 输出时间。

    DRF 默认把 UTC 的 ``+00:00`` 改写成 ``Z``；日历接口需要显式偏移，
    便于前端直接按偏移解析并与其他时区的时间比较，故在此覆盖输出实现。
    """

    def to_representation(self, value: datetime) -> str:
        """按当前时区输出带偏移的 ISO 8601 字符串。"""
        return self.enforce_timezone(value).isoformat()


class EventSerializer(serializers.ModelSerializer[Event]):
    """日程读写序列化器。

    结束时刻必须晚于开始时刻，违反时错误定位到 ``ends_at``。
    全天事件的日历日边界由客户端按用户本地时区生成，并提交带偏移的 ISO 8601 时刻；
    后端只原样保存时刻并校验起止先后，不按服务器时区二次规整，因此 ``all_day``
    仅标记展示形态，不影响起止时刻。``USE_TZ=True`` 下库中存 UTC 时刻，
    读回为带偏移的 ISO 8601 字符串。
    写操作接收 ``tag_ids`` 主键列表，读操作返回 ``tags`` 摘要数组。
    """

    # 显式声明时间字段：格式错误给出中文提示，必填性在 ``validate`` 里统一校验，
    # 以便部分更新只带一个时间字段时能沿用实例上的现值。
    starts_at = OffsetDateTimeField(
        required=False,
        error_messages={"invalid": "开始时间格式不正确，请使用 ISO 8601 格式。"},
    )
    ends_at = OffsetDateTimeField(
        required=False,
        error_messages={"invalid": "结束时间格式不正确，请使用 ISO 8601 格式。"},
    )
    # 颜色必须落在受控色板内；未传时沿用模型默认色，故声明为可选。
    color = serializers.ChoiceField(
        choices=EVENT_COLOR_CHOICES,
        required=False,
        error_messages={"invalid_choice": "颜色不在受控色板内，请选择允许的颜色值。"},
    )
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

    class Meta:
        """序列化器配置：暴露字段与只读约束。"""

        model = Event
        fields = (
            "id",
            "title",
            "description",
            "location",
            "starts_at",
            "ends_at",
            "all_day",
            "color",
            "tags",
            "tag_ids",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("id", "created_at", "updated_at")

    def validate_tag_ids(self, value: list[Tag]) -> list[Tag]:
        """只允许关联当前用户自己的标签。"""
        owner = self.context["request"].user
        return _ensure_own_tags(value, owner)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        """校验起止时间必填与先后顺序。

        部分更新只带一个字段时，未出现在请求里的字段沿用实例上的现值；
        全天事件的边界由客户端按用户本地时区生成，这里不再按服务器时区规整，
        只按原始入参校验先后顺序，避免改写客户端提交的时刻。
        """
        instance = self.instance
        starts_at: datetime | None = attrs.get("starts_at", getattr(instance, "starts_at", None))
        ends_at: datetime | None = attrs.get("ends_at", getattr(instance, "ends_at", None))
        if starts_at is None:
            msg = "请填写开始时间。"
            raise serializers.ValidationError({"starts_at": msg})
        if ends_at is None:
            msg = "请填写结束时间。"
            raise serializers.ValidationError({"ends_at": msg})
        if ends_at <= starts_at:
            msg = "结束时间必须晚于开始时间。"
            raise serializers.ValidationError({"ends_at": msg})
        return attrs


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
