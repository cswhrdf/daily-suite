"""toolkit 应用的序列化器模块。

业务序列化器按功能模块分组，在各实体落地时逐个加入本模块；
写操作接收扁平的主键列表（如 ``tag_ids``），读操作返回嵌套摘要，
使前端在列表页可直接渲染标签胶囊，无需为每个实体补一次标签查询。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from dateutil.rrule import rrulestr
from rest_framework import serializers

from toolkit.models.event import EVENT_COLOR_CHOICES, Event
from toolkit.models.folder import Folder
from toolkit.models.note import Note
from toolkit.models.plugin import (
    PLUGIN_CONFIG_STATE_CHOICES,
    SCOPE_TYPE_CHOICES,
    SCOPE_TYPE_FOLDER,
    SCOPE_TYPE_NOTE,
    SCOPE_TYPE_USER,
    PluginConfig,
    PluginDefinition,
)
from toolkit.models.sticky_note import STICKY_NOTE_COLOR_CHOICES, StickyNote
from toolkit.models.tag import TAG_COLOR_CHOICES, Tag
from toolkit.models.todo import (
    TODO_PRIORITY_CHOICES,
    TODO_STATUS_CHOICES,
    TODO_STATUS_PENDING,
    Todo,
)
from toolkit.services.folder import validate_folder_parent
from toolkit.services.markdown import extract_plain_text, sanitize_html
from toolkit.services.plugin_config import resolve_plugin_config
from toolkit.services.todo_state import derive_completed_at, status_transition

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
        :func:`toolkit.services.todo_state.status_transition`。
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


class OffsetDateTimeField(serializers.DateTimeField):
    """以带显式时区偏移的 ISO 8601 输出时间。

    DRF 默认把 UTC 的 ``+00:00`` 改写成 ``Z``；日历接口需要显式偏移，
    便于前端直接按偏移解析并与其他时区的时间比较，故在此覆盖输出实现。
    """

    def to_representation(self, value: datetime) -> str:
        """按当前时区输出带偏移的 ISO 8601 字符串。"""
        return self.enforce_timezone(value).isoformat()


class EventSerializer(TagRelatedFieldsMixin, serializers.ModelSerializer[Event]):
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


class NoteMoveSerializer(serializers.Serializer[Any]):
    """笔记移动的请求体：目标文件夹与该文件夹下全部笔记主键的有序列表。"""

    folder_id = serializers.PrimaryKeyRelatedField(
        source="folder",
        queryset=Folder.objects.all(),
        required=False,
        allow_null=True,
        error_messages={"does_not_exist": "文件夹不存在。"},
    )
    ordered_ids = serializers.ListField(
        child=serializers.IntegerField(error_messages={"invalid": "笔记 ID 必须是整数。"}),
        allow_empty=False,
        error_messages={
            "required": "请提供 ordered_ids。",
            "not_a_list": "ordered_ids 必须是整数列表。",
            "empty": "ordered_ids 不能为空。",
        },
    )


class FolderMoveSerializer(serializers.Serializer[Any]):
    """文件夹移动的请求体：目标父级与该父级下全部同级文件夹主键的有序列表。"""

    parent_id = serializers.PrimaryKeyRelatedField(
        source="parent",
        queryset=Folder.objects.all(),
        required=False,
        allow_null=True,
        error_messages={"does_not_exist": "上级文件夹不存在。"},
    )
    ordered_ids = serializers.ListField(
        child=serializers.IntegerField(error_messages={"invalid": "文件夹 ID 必须是整数。"}),
        allow_empty=False,
        error_messages={
            "required": "请提供 ordered_ids。",
            "not_a_list": "ordered_ids 必须是整数列表。",
            "empty": "ordered_ids 不能为空。",
        },
    )


class FolderSerializer(serializers.ModelSerializer[Folder]):
    """文件夹的读写序列化器。

    ``parent_id`` 可空，为空表示根级文件夹；``position`` 由服务端维护
    （新建时追加到同级末尾），客户端即使传入也会被忽略。
    列表返回扁平结构，前端按 ``parent_id`` 自行组树。
    """

    # 上级文件夹对外统一用 ``parent_id`` 表达，与笔记、待办的外键风格保持一致。
    parent_id = serializers.PrimaryKeyRelatedField(
        source="parent",
        queryset=Folder.objects.all(),
        required=False,
        allow_null=True,
        error_messages={"does_not_exist": "上级文件夹不存在。"},
    )

    class Meta:
        """序列化器配置：暴露字段与只读约束。"""

        model = Folder
        fields = ("id", "parent_id", "name", "position", "created_at", "updated_at")
        read_only_fields = ("id", "position", "created_at", "updated_at")

    def validate_parent_id(self, value: Folder | None) -> Folder | None:
        """校验上级文件夹的归属与层级，违反时错误定位到 ``parent_id``。

        跨用户主键同样能通过存在性校验，因此先按归属拦一次；防环规则收敛在
        :func:`toolkit.services.folder.validate_folder_parent`，本方法只负责转交，
        让接口错误与模型层共用同一套中文文案。
        """
        if value is None:
            return None
        owner: User = self.context["request"].user
        if value.owner_id != owner.pk:
            msg = "只能把文件夹挂到当前用户自己的文件夹下。"
            raise serializers.ValidationError(msg)
        validate_folder_parent(value, current=self.instance)
        return value


def _build_content_text(markdown_source: str) -> str:
    """把 Markdown 源清洗内嵌 HTML 后提取为搜索索引文本。

    ``content_md`` 本身原样落库，清洗只作用于派生索引：先按白名单去掉 Markdown
    中内嵌的危险 HTML（脚本、事件属性等），再抽取纯文本，避免脚本源码进入索引。
    """
    return extract_plain_text(sanitize_html(markdown_source))


class NoteSerializer(serializers.ModelSerializer[Note]):
    """笔记的读写序列化器。

    ``content_md`` 是 Markdown 源，``content_text`` 由服务端在保存时用
    markdown-it-py 从源文本提取并作为搜索索引，客户端只读；
    ``folder_id`` 可空，为空表示笔记位于根目录；``position`` 是「用户 + 文件夹」
    组内的手工顺序，新建时追加到末尾、移动时整体重排，同样只读。
    列表、新建与局部更新的请求体共用本 schema，详情响应额外返回 ``resolved_plugins``。
    """

    # 所属文件夹对外用 ``folder_id`` 表达，可空表示笔记位于根目录。
    folder_id = serializers.PrimaryKeyRelatedField(
        source="folder",
        queryset=Folder.objects.all(),
        required=False,
        allow_null=True,
        error_messages={"does_not_exist": "文件夹不存在。"},
    )

    class Meta:
        """序列化器配置：``content_text`` 与时间戳一律由服务端维护。"""

        model = Note
        fields = (
            "id",
            "folder_id",
            "title",
            "content_md",
            "content_text",
            "position",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("id", "content_text", "position", "created_at", "updated_at")

    def validate_folder_id(self, value: Folder | None) -> Folder | None:
        """只允许把笔记放进当前用户自己的文件夹。"""
        if value is None:
            return None
        owner: User = self.context["request"].user
        if value.owner_id != owner.pk:
            msg = "只能把笔记放到当前用户自己的文件夹下。"
            raise serializers.ValidationError(msg)
        return value

    def create(self, validated_data: dict[str, Any]) -> Note:
        """创建笔记，并由 Markdown 源生成搜索索引文本。"""
        validated_data["content_text"] = _build_content_text(validated_data["content_md"])
        return super().create(validated_data)

    def update(self, instance: Note, validated_data: dict[str, Any]) -> Note:
        """更新笔记；无论本次是否改动 ``content_md`` 都重算索引文本。

        重算而非沿用旧值，可保证索引与 Markdown 源永远一致，部分更新只带
        ``title`` 时也不会把旧索引留下。
        """
        content_md: str = validated_data.get("content_md", instance.content_md)
        validated_data["content_text"] = _build_content_text(content_md)
        return super().update(instance, validated_data)


class NoteDetailSerializer(NoteSerializer):
    """笔记详情序列化器：在列表字段之外附带插件开关的解析结果。

    ``resolved_plugins`` 是「笔记 → 文件夹逐级向上 → 用户 → 全局默认」就近覆盖后的
    最终开关字典，键为插件 ``key``，值为该插件在当前笔记上是否开启；
    解析结果只读，逐层覆盖在服务端完成，客户端不需要自行合并。
    """

    resolved_plugins = serializers.SerializerMethodField()

    class Meta:
        """序列化器配置：详情在列表字段之后追加 ``resolved_plugins``。"""

        model = Note
        fields = (
            "id",
            "folder_id",
            "title",
            "content_md",
            "content_text",
            "position",
            "created_at",
            "updated_at",
            "resolved_plugins",
        )
        read_only_fields = (
            "id",
            "content_text",
            "position",
            "created_at",
            "updated_at",
            "resolved_plugins",
        )

    def get_resolved_plugins(self, note: Note) -> dict[str, bool]:
        """按就近覆盖规则解析当前笔记上每个插件的最终开关状态。"""
        user: User = self.context["request"].user
        return resolve_plugin_config(user, note)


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
