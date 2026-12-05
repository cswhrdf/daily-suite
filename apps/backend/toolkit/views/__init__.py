"""toolkit 应用的视图模块。

业务视图集按功能模块分组，在各实体落地时逐个加入本模块；
认证与权限沿用全局 DRF 配置，本模块不覆盖认证类。
各视图集共用的「按归属用户过滤 + 新建时写入归属」规则见 :mod:`toolkit.views.base`。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any, cast

from django.db import transaction
from django_filters.rest_framework import DjangoFilterBackend
from drf_spectacular.utils import OpenApiResponse, extend_schema, extend_schema_view
from rest_framework import mixins, serializers, viewsets
from rest_framework.decorators import action
from rest_framework.filters import OrderingFilter
from rest_framework.response import Response
from rest_framework.views import APIView

from toolkit.filters import EventFilterSet, NoteFilterSet, StickyNoteFilterSet, TodoFilterSet
from toolkit.models.event import Event
from toolkit.models.folder import Folder
from toolkit.models.note import Note
from toolkit.models.plugin import PluginConfig, PluginDefinition
from toolkit.models.sticky_note import StickyNote
from toolkit.models.tag import Tag
from toolkit.models.todo import TODO_STATUS_PENDING, Todo
from toolkit.schema import crud_schema_view
from toolkit.serializers import (
    EventSerializer,
    FolderMoveSerializer,
    FolderSerializer,
    NoteDetailSerializer,
    NoteMoveSerializer,
    NoteSerializer,
    PluginConfigBulkUpdateSerializer,
    PluginConfigQuerySerializer,
    PluginConfigSerializer,
    PluginDefinitionSerializer,
    StickyNoteConvertToTodoResultSerializer,
    StickyNoteConvertToTodoSerializer,
    StickyNoteReorderSerializer,
    StickyNoteSerializer,
    TagSerializer,
    TodoMoveSerializer,
    TodoSerializer,
    ensure_one_level_parent,
)
from toolkit.services.folder import validate_folder_parent
from toolkit.services.ordering import (
    OrderingMessages,
    apply_positions,
    ensure_ordered_ids,
    next_position,
)
from toolkit.services.todo_state import status_transition
from toolkit.views.base import OwnerScopedModelViewSet

if TYPE_CHECKING:
    from django.contrib.auth.models import User
    from django.db.models import QuerySet
    from rest_framework.request import Request
    from rest_framework.serializers import BaseSerializer

# 便签列表的默认排序：置顶在前，同组内按手工位置升序。
STICKY_NOTE_DEFAULT_ORDERING: tuple[str, ...] = ("-is_pinned", "position")

# 待办列表的默认排序：先按状态分组，组内按手工位置升序。
TODO_DEFAULT_ORDERING: tuple[str, ...] = ("status", "position")

# 日程列表的默认排序：按开始时间升序，日历按时间轴渲染时无需前端重排。
EVENT_DEFAULT_ORDERING: tuple[str, ...] = ("starts_at",)

# 便签标题与内容都为空时，转出的待办所用的兜底标题。
TODO_TITLE_FALLBACK = "未命名待办"

# 便签整体重排的三条校验文案：与既有接口错误提示逐字一致，前端按文案区分原因。
STICKY_NOTE_REORDER_MESSAGES = OrderingMessages(
    duplicate="ordered_ids 中不能包含重复的便签 ID。",
    foreign="ordered_ids 中存在不属于当前用户的便签 ID。",
    incomplete="ordered_ids 必须包含当前用户的全部未归档便签。",
)

# 待办移动的三条校验文案：同上，逐字保留，便签与待办各自提示自己的实体名。
TODO_MOVE_MESSAGES = OrderingMessages(
    duplicate="ordered_ids 中不能包含重复的待办 ID。",
    foreign="ordered_ids 中存在不属于当前用户的待办 ID。",
    incomplete="ordered_ids 必须包含目标状态列下的全部待办。",
)

# 移动动作一次落库的字段：位置 + 状态派生带来的完成时间与重复任务时间窗口。
TODO_MOVE_UPDATE_FIELDS: tuple[str, ...] = (
    "position",
    "status",
    "completed_at",
    "starts_at",
    "due_at",
)

# 笔记移动到目标文件夹时的三条校验文案：实体名换成「笔记」。
NOTE_MOVE_MESSAGES = OrderingMessages(
    duplicate="ordered_ids 中不能包含重复的笔记 ID。",
    foreign="ordered_ids 中存在不属于当前用户的笔记 ID。",
    incomplete="ordered_ids 必须包含目标文件夹下的全部笔记。",
)

# 文件夹移动到目标父级时的三条校验文案：实体名换成「文件夹」。
FOLDER_MOVE_MESSAGES = OrderingMessages(
    duplicate="ordered_ids 中不能包含重复的文件夹 ID。",
    foreign="ordered_ids 中存在不属于当前用户的文件夹 ID。",
    incomplete="ordered_ids 必须包含目标父级下的全部文件夹。",
)

# 目标文件夹归属与防环校验的错误文案：与各自的序列化器字段错误逐字一致。
NOTE_MOVE_FOLDER_ERROR = "只能把笔记放到当前用户自己的文件夹下。"
FOLDER_MOVE_PARENT_ERROR = "只能把文件夹挂到当前用户自己的文件夹下。"


def _lock_owner_row(owner: User) -> None:
    """在事务内锁住当前用户行，串行化同一用户的排序位置分配。

    便签、待办、笔记与文件夹的 ``position`` 都由「当前最大值 + 1」算出，同一用户
    并发新建时两个请求可能读到同一个最大值而抢到相同位置；锁住用户行后位置分配
    按用户串行，不同用户之间互不阻塞。
    """
    type(owner).objects.select_for_update().get(pk=owner.pk)


def _next_sticky_note_position(owner: User) -> int:
    """返回该用户追加一条便签时应使用的 ``position``，空集合从 0 开始。

    便签的 ``position`` 只是「同一用户全部未归档便签」内的手工顺序，没有状态
    与父任务维度；分组查询集在此构造，通用算法见 :func:`services.ordering.next_position`。
    """
    return next_position(StickyNote.objects.filter(owner=owner))


def _next_todo_position(owner: User, status: str, parent_id: int | None) -> int:
    """返回该用户在给定状态与父任务分组内追加待办时应使用的 ``position``。

    待办的 ``position`` 是「同一用户 + 同一状态 + 同一父任务」组内的手工顺序：
    看板与列表只排顶级任务（``parent_id`` 为空），子任务由各自的父任务单独成组，
    因此顶级任务与每个父任务下的子任务都各算各的最大值，空集合从 0 开始。
    """
    queryset = Todo.objects.filter(owner=owner, status=status)
    queryset = (
        queryset.filter(parent_id=parent_id)
        if parent_id is not None
        else queryset.filter(parent__isnull=True)
    )
    return next_position(queryset)


def _note_target_group_ids(
    moved: Note,
    folder_id: int | None,
    notes: dict[int, Note],
) -> set[int]:
    """返回笔记移动动作目标文件夹分组的主键集合。

    ``notes`` 是当前用户的全部笔记（按主键索引）。目标组由「已位于目标文件夹的
    笔记」加上「被移动的笔记」构成，目标文件夹为空即根目录分组，与前端按文件夹
    展开的列表排序范围一致。
    """
    return {
        note.pk for note in notes.values() if note.pk == moved.pk or note.folder_id == folder_id
    }


def _folder_target_group_ids(
    moved: Folder,
    parent_id: int | None,
    folders: dict[int, Folder],
) -> set[int]:
    """返回文件夹移动动作目标父级下同级分组的主键集合。

    ``folders`` 是当前用户的全部文件夹（按主键索引）。目标组由「已位于目标
    父级的文件夹」加上「被移动的文件夹」构成，目标父级为空即根级分组。
    """
    return {
        folder.pk
        for folder in folders.values()
        if folder.pk == moved.pk or folder.parent_id == parent_id
    }


@crud_schema_view(
    TagSerializer,
    "标签",
    destroy_description="标签已删除，关联的便签、待办、日程不受影响。",
)
class TagViewSet(OwnerScopedModelViewSet[Tag]):
    """全局标签的增删改查视图集。

    查询集始终按当前登录用户过滤，因此访问他人的标签在取对象阶段即返回 404，
    不依赖额外的对象级权限类。
    """

    serializer_class = TagSerializer
    # 归属过滤由基类统一追加，这里用 all() 提供模型信息供 schema 生成推导；
    # 若用 none()，基类拿到的已经是空集，追加 owner 过滤后永远取不到数据。
    queryset = Tag.objects.all()
    search_fields = ("name",)
    ordering_fields = ("name", "created_at")
    # 未显式传 ordering 时默认按名称升序，保证列表顺序稳定。
    ordering = ("name",)


@crud_schema_view(
    StickyNoteSerializer,
    "便签",
    destroy_description="便签已删除，关联标签与来源记录的引用不受影响。",
)
class StickyNoteViewSet(OwnerScopedModelViewSet[StickyNote]):
    """便签的增删改查视图集，附带整体重排与转待办两个动作。

    查询集始终按当前登录用户过滤，访问他人便签在取对象阶段即返回 404；
    列表未显式指定归档条件时只返回未归档便签，归档分组需带 ``is_archived=true``。
    """

    serializer_class = StickyNoteSerializer
    # 归属过滤由基类统一追加，这里用 all() 提供模型信息供 schema 生成推导。
    queryset = StickyNote.objects.all()
    # ``tag`` 接收标签主键，便于前端按标签筛选便签；``is_archived`` 决定展示哪个分组。
    filterset_class = StickyNoteFilterSet
    search_fields = ("title", "content")
    # 显式白名单：只有这四个字段可排序，避免客户端按任意字段排序暴露内部结构。
    # 包含 ``is_pinned`` 是为了让客户端显式传 ``ordering=-is_pinned,position``
    # 时仍能保留置顶优先，而不是被过滤成只剩 ``position``。
    ordering_fields = ("is_pinned", "position", "created_at", "updated_at")
    ordering = STICKY_NOTE_DEFAULT_ORDERING

    def get_queryset(self) -> QuerySet[StickyNote]:
        """只返回当前用户的便签；列表默认排除归档，其余动作可直达归档便签。"""
        queryset = super().get_queryset()
        # 列表未显式传归档条件时补上「未归档」，保持列表页默认只展示活跃便签；
        # 详情、更新、删除等动作保留全部便签，否则归档便签无法被恢复或删除。
        if self.action == "list" and self.request.query_params.get("is_archived") is None:
            queryset = queryset.filter(is_archived=False)
        return queryset

    def perform_create(self, serializer: BaseSerializer[StickyNote]) -> None:
        """落库时归属当前用户，并把新便签追加到该用户便签的末尾。"""
        owner = self.owner
        with transaction.atomic():
            _lock_owner_row(owner)
            serializer.save(owner=owner, position=_next_sticky_note_position(owner))

    @extend_schema(
        summary="整体重排便签顺序",
        request=StickyNoteReorderSerializer,
        responses=OpenApiResponse(
            response=StickyNoteSerializer(many=True),
            description="返回重排后的便签列表。",
        ),
    )
    @action(detail=False, methods=["post"], url_path="reorder")
    def reorder(self, request: Request) -> Response:
        """按 ``ordered_ids`` 的顺序整体重写当前用户未归档便签的 ``position``。

        先把三类非法入参（重复 ID、数量不符、含他人 ID）全部校验完，再在单个事务里
        写入，因此任一条校验失败都返回 400 且数据库中位置保持不变。
        """
        owner = self.owner
        payload = StickyNoteReorderSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        ordered_ids: list[int] = payload.validated_data["ordered_ids"]

        active_notes = StickyNote.objects.filter(owner=owner, is_archived=False)
        notes = {note.pk: note for note in active_notes}

        with transaction.atomic():
            ensure_ordered_ids(ordered_ids, notes, STICKY_NOTE_REORDER_MESSAGES)
            ordered_notes = apply_positions(
                notes.values(),
                ordered_ids,
                manager=StickyNote.objects,
            )

        return Response(self.get_serializer(ordered_notes, many=True).data)

    @extend_schema(
        summary="便签转为待办",
        request=StickyNoteConvertToTodoSerializer,
        responses=OpenApiResponse(
            response=StickyNoteConvertToTodoResultSerializer,
            description="返回更新后的便签与新建的待办。",
        ),
    )
    @action(detail=True, methods=["post"], url_path="convert-to-todo")
    def convert_to_todo(
        self,
        request: Request,
        pk: str | None = None,  # noqa: ARG002 - pk 由 DRF 路由注入，取对象统一走 get_object
    ) -> Response:
        """把便签复制成一条待办，便签本身保留。

        ``due_at``/``priority``/``status`` 均可选，非法取值在写入前即返回 400；
        便签的标签复制到待办上，来源便签写入 ``source_sticky_note`` 便于回查。
        """
        # 便签获取走 ``get_queryset``，他人便签在此即 404，后续不产生任何写入。
        note = self.get_object()
        owner = self.owner
        options = StickyNoteConvertToTodoSerializer(data=request.data)
        options.is_valid(raise_exception=True)

        # 标题为空时退化为内容摘要，两者都为空才使用兜底标题，保证待办标题非空。
        payload: dict[str, Any] = {
            "title": note.title or note.content[:50] or TODO_TITLE_FALLBACK,
            "description": note.content,
            **cast("dict[str, Any]", options.validated_data),
        }
        serializer = TodoSerializer(data=payload, context=self.get_serializer_context())
        serializer.is_valid(raise_exception=True)
        status_value: str = cast("str", payload.get("status", TODO_STATUS_PENDING))

        with transaction.atomic():
            _lock_owner_row(owner)
            # 便签转出的待办始终是顶级任务，父任务为空，位置按顶级任务分组追加。
            todo = serializer.save(
                owner=owner,
                position=_next_todo_position(owner, status_value, None),
                source_sticky_note=note,
                tags=list(note.tags.all()),
            )
        result = {"sticky_note": note, "todo": todo}
        return Response(StickyNoteConvertToTodoResultSerializer(result).data)


@crud_schema_view(
    TodoSerializer,
    "待办",
    destroy_description="待办已删除，其子任务的指向上级引用随之解除。",
)
class TodoViewSet(OwnerScopedModelViewSet[Todo]):
    """待办的增删改查视图集，附带跨状态列的移动动作。

    查询集始终按当前登录用户过滤，访问他人待办在取对象阶段即返回 404；
    ``position`` 是「状态 + 父任务」组内的手工顺序，新建时追加到对应组的末尾，
    顶级任务（``parent`` 为空）与各父任务下的子任务分开排序。
    """

    serializer_class = TodoSerializer
    # 归属过滤由基类统一追加，这里用 all() 提供模型信息供 schema 生成推导。
    queryset = Todo.objects.all()
    filterset_class = TodoFilterSet
    # 显式白名单：只允许按这四个字段排序，避免客户端借助任意字段探测内部结构。
    ordering_fields = ("position", "created_at", "due_at", "priority")
    ordering = TODO_DEFAULT_ORDERING

    def perform_create(self, serializer: BaseSerializer[Todo]) -> None:
        """落库时归属当前用户，并把新待办追加到对应「状态 + 父任务」组的末尾。"""
        owner = self.owner
        status_value: str = cast(
            "str",
            serializer.validated_data.get("status", TODO_STATUS_PENDING),
        )
        parent: Todo | None = cast("Todo | None", serializer.validated_data.get("parent"))
        parent_id = None if parent is None else parent.pk
        with transaction.atomic():
            _lock_owner_row(owner)
            serializer.save(
                owner=owner,
                position=_next_todo_position(owner, status_value, parent_id),
            )

    def perform_update(self, serializer: BaseSerializer[Todo]) -> None:
        """更新待办；本次改动父任务时再兜底校验一次一层子任务约束。"""
        if "parent" in serializer.validated_data:
            ensure_one_level_parent(
                cast("Todo", serializer.instance),
                cast("Todo | None", serializer.validated_data["parent"]),
            )
        super().perform_update(serializer)

    @extend_schema(
        summary="移动待办到目标状态列",
        request=TodoMoveSerializer,
        responses=OpenApiResponse(
            response=TodoSerializer(many=True),
            description="返回移动后的目标列待办列表。",
        ),
    )
    @action(detail=True, methods=["post"], url_path="move")
    def move(self, request: Request, pk: str | None = None) -> Response:  # noqa: ARG002 - pk 由路由注入
        """把待办移动到目标状态列，并按 ``ordered_ids`` 重写目标列的组内顺序。

        排序范围是「目标状态 + 被移动待办的父任务」这一组：顶级任务与子任务
        各自成组，互不要求对方的主键。所有校验在事务内完成后才写入：
        ``ordered_ids`` 不得重复、必须全部属于当前用户，并且必须恰好是目标组
        （含被移动的待办）的全部主键；任一条不满足都返回 400，且数据库不留任何改动。
        """
        # 待办获取走 ``get_queryset``，他人待办在此即 404，后续不产生任何写入。
        moved = self.get_object()
        owner = self.owner
        payload = TodoMoveSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        status_value: str = payload.validated_data["status"]
        ordered_ids: list[int] = payload.validated_data["ordered_ids"]

        with transaction.atomic():
            _lock_owner_row(owner)
            todos = {todo.pk: todo for todo in Todo.objects.filter(owner=owner)}
            target = todos[moved.pk]
            ensure_ordered_ids(
                ordered_ids,
                todos,
                TODO_MOVE_MESSAGES,
                expected_ids=_target_group_ids(target, status_value, todos),
            )
            # 状态真正发生变化时才重写完成时间：在同一列内挪动不刷新完成时间。
            if target.status != status_value:
                for field, value in status_transition(
                    status_value,
                    rule_value=target.rrule,
                    starts_at=target.starts_at,
                    due_at=target.due_at,
                ).items():
                    setattr(target, field, value)
            ordered = apply_positions(
                todos.values(),
                ordered_ids,
                manager=Todo.objects,
                update_fields=TODO_MOVE_UPDATE_FIELDS,
            )

        return Response(self.get_serializer(ordered, many=True).data)


@crud_schema_view(
    EventSerializer,
    "日程",
    destroy_description="日程已删除，日历中的对应标记随之移除。",
)
class EventViewSet(OwnerScopedModelViewSet[Event]):
    """日程的增删改查视图集。

    查询集始终按当前登录用户过滤，访问他人日程在取对象阶段即返回 404；
    列表支持标签、关键字与时间范围（相交语义）筛选，默认按开始时间升序。
    本期只提供 CRUD 与范围查询，不设自定义动作。
    """

    serializer_class = EventSerializer
    # 归属过滤由基类统一追加，这里用 all() 提供模型信息供 schema 生成推导。
    queryset = Event.objects.all()
    filterset_class = EventFilterSet
    # 显式白名单：只允许按这三个字段排序，避免客户端借助任意字段探测内部结构。
    ordering_fields = ("starts_at", "created_at", "updated_at")
    ordering = EVENT_DEFAULT_ORDERING


def _target_group_ids(moved: Todo, status_value: str, todos: dict[int, Todo]) -> set[int]:
    """返回移动动作目标列分组的主键集合。

    ``todos`` 是当前用户的全部待办（按主键索引）。目标组由「已处于目标状态、
    且与被移动待办同父任务（顶级任务即 ``parent_id`` 为空）的待办」加上
    「被移动的待办」构成，与前端看板/子任务列表的排序范围一致，这样从别的列
    拖进目标组、列内重排、子任务重排共用同一套校验。
    """
    return {
        todo.pk
        for todo in todos.values()
        if todo.pk == moved.pk
        or (todo.status == status_value and todo.parent_id == moved.parent_id)
    }


# 文件夹六个操作的接口说明：列表强调扁平结构与默认排序，写入强调防环与只读字段，
# 删除强调「不级联」的策略差异；三者的共通开头保持一致，便于前端对照。
FOLDER_LIST_DESCRIPTION = (
    "文件夹的增删改查视图集。\n"
    "\n"
    "查询集始终按当前登录用户过滤，访问他人文件夹在取对象阶段即返回 404；\n"
    "列表返回扁平的文件夹数组（含 ``parent_id`` 与 ``position``），默认按\n"
    "``position`` 升序，层级关系由前端按 ``parent_id`` 自行组树。"
)
FOLDER_WRITE_DESCRIPTION = (
    "文件夹的增删改查视图集。\n"
    "\n"
    "查询集始终按当前登录用户过滤，访问他人文件夹在取对象阶段即返回 404；\n"
    "``parent_id`` 可空，为空表示根级文件夹，非空时必须指向当前用户自己的文件夹，\n"
    "且不能指向自身或自身的任意后代，违反时错误定位到 ``parent_id``。\n"
    "``position`` 与时间戳由服务端维护，客户端传入一律忽略；新建时追加到同级末尾，\n"
    "同级内整体重排与跨父级移动走 ``move`` 动作。"
)
FOLDER_DESTROY_DESCRIPTION = (
    "文件夹的增删改查视图集。\n"
    "\n"
    "删除不级联：被删文件夹的直接子文件夹上移到被删文件夹的父级（``parent_id``\n"
    "改指祖父；被删文件夹本身在根级时，子文件夹一并成为根级），该文件夹下的\n"
    "笔记 ``folder_id`` 置空（移入根目录），笔记数据本身不删除。"
)

# 笔记五个操作的接口说明：列表强调索引搜索，写入强调服务端生成的 ``content_text``，
# 详情强调就近覆盖后的 ``resolved_plugins``。
NOTE_LIST_DESCRIPTION = (
    "笔记的增删改查视图集。\n"
    "\n"
    "查询集始终按当前登录用户过滤，访问他人笔记在取对象阶段即返回 404；\n"
    "列表默认按 ``position`` 升序，即前端拖拽后的手工顺序，关键字搜索走服务端\n"
    "生成的 ``content_text``，因此不需要对 Markdown 源做全文扫描。列表项不返回\n"
    "``resolved_plugins``，只有详情接口才附带四个作用域解析后的插件开关。"
)
NOTE_CREATE_DESCRIPTION = (
    "笔记的增删改查视图集。\n"
    "\n"
    "查询集始终按当前登录用户过滤，访问他人笔记在取对象阶段即返回 404；\n"
    "请求体只接收 ``title``、``content_md`` 与 ``folder_id``，``folder_id`` 可空，\n"
    "为空表示笔记位于根目录；新建时 ``position`` 追加到目标文件夹末尾，\n"
    "``content_text``、``position`` 与时间戳由服务端生成，客户端传入一律忽略。"
)
NOTE_RETRIEVE_DESCRIPTION = (
    "笔记的增删改查视图集。\n"
    "\n"
    "查询集始终按当前登录用户过滤，访问他人笔记在取对象阶段即返回 404；\n"
    "详情在列表字段之外额外返回 ``resolved_plugins``，即按就近覆盖规则解析后的\n"
    "最终插件开关字典。"
)
NOTE_PARTIAL_UPDATE_DESCRIPTION = (
    "笔记的增删改查视图集。\n"
    "\n"
    "查询集始终按当前登录用户过滤，访问他人笔记在取对象阶段即返回 404；\n"
    "局部更新只写 ``title``、``content_md``、``folder_id``，``content_text`` 由服务端\n"
    "按新的 Markdown 源重新提取，客户端传入一律忽略。"
)
NOTE_DESTROY_DESCRIPTION = (
    "笔记的增删改查视图集。\n"
    "\n"
    "查询集始终按当前登录用户过滤，访问他人笔记在取对象阶段即返回 404；\n"
    "删除只移除笔记本身，不影响所属文件夹。"
)

# 插件定义只有只读列表：注册表由开发者维护，接口不承担写入职责。
PLUGIN_DEFINITION_LIST_DESCRIPTION = (
    "插件定义的只读视图集。\n"
    "\n"
    "注册表由开发者维护，属于全局系统级数据，条目数量少且不区分用户，\n"
    "因此不分页，直接返回完整数组；客户端不得通过本接口写入任何字段。"
)

# 插件配置是集合级读写：GET 支持三个可选过滤条件，PUT 按单作用域整体覆盖。
PLUGIN_CONFIG_LIST_DESCRIPTION = (
    "插件开关配置的读写视图集。\n"
    "\n"
    "只返回当前用户的配置，可按作用域类型、作用域主键与插件键过滤，三个条件都可选。\n"
    "条目数量与插件数同量级，因此不分页，直接返回完整数组；\n"
    "``scope_type=user`` 时 ``scope_id`` 为空，其余作用域为对应实体主键。"
)
PLUGIN_CONFIG_UPDATE_DESCRIPTION = (
    "插件开关配置的读写视图集。\n"
    "\n"
    "按「单个作用域」整作用域覆盖式写入：``configs`` 是该作用域的完整快照，\n"
    "服务端以它为准重写该作用域的插件开关，而不是与已有记录做增量合并；\n"
    "``state=inherit`` 表示不在本层覆盖，解析时沿用上层取值。\n"
    "返回该作用域更新后的完整配置数组。"
)


@extend_schema_view(
    list=extend_schema(
        summary="列出文件夹",
        description=FOLDER_LIST_DESCRIPTION,
        responses=OpenApiResponse(
            response=FolderSerializer(many=True),
            description="分页返回当前用户的文件夹列表。",
        ),
    ),
    create=extend_schema(
        summary="新建文件夹",
        description=FOLDER_WRITE_DESCRIPTION,
        responses=OpenApiResponse(
            response=FolderSerializer,
            description="返回新建的文件夹。",
        ),
    ),
    retrieve=extend_schema(
        summary="获取文件夹详情",
        description=FOLDER_WRITE_DESCRIPTION,
        responses=OpenApiResponse(
            response=FolderSerializer,
            description="返回指定文件夹。",
        ),
    ),
    partial_update=extend_schema(
        summary="局部更新文件夹",
        description=FOLDER_WRITE_DESCRIPTION,
        responses=OpenApiResponse(
            response=FolderSerializer,
            description="返回更新后的文件夹。",
        ),
    ),
    destroy=extend_schema(
        summary="删除文件夹",
        description=FOLDER_DESTROY_DESCRIPTION,
        responses={
            204: OpenApiResponse(
                response=None,
                description="文件夹已删除，子文件夹上移一级，原文件夹下的笔记移入根目录。",
            ),
        },
    ),
)
class FolderViewSet(OwnerScopedModelViewSet[Folder]):
    """文件夹的增删改查视图集。

    查询集始终按当前登录用户过滤，访问他人文件夹在取对象阶段即返回 404；
    ``parent_id`` 可空，为空表示根级文件夹，非空时必须指向当前用户自己的文件夹，
    且不能指向自身或自身的任意后代，违反时错误定位到 ``parent_id``。
    ``position`` 与时间戳由服务端维护，客户端传入一律忽略。
    """

    serializer_class = FolderSerializer
    # 归属过滤由基类统一追加；排序固定为同级手工位置，无需筛选与排序参数，故显式清空过滤链。
    queryset = Folder.objects.order_by("position")
    filter_backends = ()
    # 契约只提供局部更新：整体替换文件夹会让漏传的 ``parent_id`` 在多层级结构里
    # 产生难以预期的移动，故不开放 PUT。
    http_method_names = ("get", "post", "patch", "delete", "head", "options")

    def perform_create(self, serializer: BaseSerializer[Folder]) -> None:
        """落库时归属当前用户，并把新文件夹追加到同级末尾。"""
        owner = self.owner
        parent: Folder | None = cast(
            "Folder | None",
            serializer.validated_data.get("parent"),
        )
        queryset = Folder.objects.filter(owner=owner, parent=parent)
        with transaction.atomic():
            _lock_owner_row(owner)
            serializer.save(owner=owner, position=next_position(queryset))

    @extend_schema(
        summary="移动文件夹到目标父级",
        request=FolderMoveSerializer,
        responses=OpenApiResponse(
            response=FolderSerializer(many=True),
            description="返回移动后的目标父级同级文件夹列表。",
        ),
    )
    @action(detail=True, methods=["post"], url_path="move")
    def move(self, request: Request, pk: str | None = None) -> Response:  # noqa: ARG002 - pk 由路由注入
        """把文件夹移动到目标父级，并按 ``ordered_ids`` 重写目标同级组内的顺序。

        排序范围是「目标父级下的全部同级文件夹（含被移动的文件夹）」；父级为空
        表示移到根级。所有校验在事务内完成后才写入：``parent_id`` 必须属于当前
        用户且不能指向自身或自身的任意后代，``ordered_ids`` 不得重复、必须全部
        属于当前用户，并且必须恰好是目标组的全部主键；任一条不满足都返回 400，
        且数据库不留任何改动。
        """
        # 文件夹获取走 ``get_queryset``，他人文件夹在此即 404，后续不产生任何写入。
        moved = self.get_object()
        owner = self.owner
        payload = FolderMoveSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        parent: Folder | None = payload.validated_data.get("parent")
        ordered_ids: list[int] = payload.validated_data["ordered_ids"]
        if parent is not None and parent.owner_id != owner.pk:
            raise serializers.ValidationError({"parent_id": [FOLDER_MOVE_PARENT_ERROR]})
        try:
            validate_folder_parent(parent, current=moved)
        except serializers.ValidationError as exc:
            raise serializers.ValidationError({"parent_id": exc.detail}) from exc
        parent_id = None if parent is None else parent.pk

        with transaction.atomic():
            _lock_owner_row(owner)
            folders = {folder.pk: folder for folder in Folder.objects.filter(owner=owner)}
            target = folders[moved.pk]
            ensure_ordered_ids(
                ordered_ids,
                folders,
                FOLDER_MOVE_MESSAGES,
                expected_ids=_folder_target_group_ids(target, parent_id, folders),
            )
            target.parent_id = parent_id
            ordered = apply_positions(
                folders.values(),
                ordered_ids,
                manager=Folder.objects,
                update_fields=("position", "parent"),
            )

        return Response(self.get_serializer(ordered, many=True).data)


@extend_schema_view(
    list=extend_schema(
        summary="列出笔记",
        description=NOTE_LIST_DESCRIPTION,
        responses=OpenApiResponse(
            response=NoteSerializer(many=True),
            description="分页返回当前用户的笔记列表。",
        ),
    ),
    create=extend_schema(
        summary="新建笔记",
        description=NOTE_CREATE_DESCRIPTION,
        responses=OpenApiResponse(
            response=NoteSerializer,
            description="返回新建的笔记。",
        ),
    ),
    retrieve=extend_schema(
        summary="获取笔记详情",
        description=NOTE_RETRIEVE_DESCRIPTION,
        responses=OpenApiResponse(
            response=NoteDetailSerializer,
            description="返回指定笔记。",
        ),
    ),
    partial_update=extend_schema(
        summary="局部更新笔记",
        description=NOTE_PARTIAL_UPDATE_DESCRIPTION,
        # 写入结构与列表一致：``resolved_plugins`` 由服务端派生，不进入请求体。
        request=NoteSerializer,
        responses=OpenApiResponse(
            response=NoteDetailSerializer,
            description="返回更新后的笔记。",
        ),
    ),
    destroy=extend_schema(
        summary="删除笔记",
        description=NOTE_DESTROY_DESCRIPTION,
        responses={
            204: OpenApiResponse(
                response=None,
                description="笔记已删除。",
            ),
        },
    ),
)
class NoteViewSet(OwnerScopedModelViewSet[Note]):
    """笔记的增删改查视图集，附带跨文件夹的移动动作。

    查询集始终按当前登录用户过滤，访问他人笔记在取对象阶段即返回 404；
    列表默认按 ``position`` 升序，``folder`` 与 ``search`` 两个查询参数分别按
    文件夹与搜索索引文本筛选。``position`` 是「用户 + 文件夹」组内的手工顺序，
    新建时追加到目标文件夹末尾，移动时按 ``ordered_ids`` 整体重排。
    详情与局部更新额外返回插件开关的解析结果。
    """

    serializer_class = NoteSerializer
    # 归属过滤由基类统一追加，这里用 all() 提供模型信息供 schema 生成推导。
    queryset = Note.objects.all()
    filterset_class = NoteFilterSet
    # 关键字搜索走过滤器里的 ``search``（标题 + 纯文本索引）：显式去掉 DRF 的
    # SearchFilter，避免同名参数被它覆盖成「搜索关键词」的通用说明。
    filter_backends = (DjangoFilterBackend, OrderingFilter)
    # 显式白名单：只允许按这四个字段排序，避免客户端借助任意字段探测内部结构。
    ordering_fields = ("position", "updated_at", "created_at", "title")
    ordering = ("position",)
    # 契约只提供局部更新：Markdown 源较长，整体替换容易把未加载的字段误清空。
    http_method_names = ("get", "post", "patch", "delete", "head", "options")

    def get_serializer_class(self) -> type[BaseSerializer[Note]]:
        """详情与局部更新返回带插件解析结果的序列化器，其余操作使用列表字段。"""
        if self.action in {"retrieve", "partial_update"}:
            return NoteDetailSerializer
        return NoteSerializer

    def perform_create(self, serializer: BaseSerializer[Note]) -> None:
        """落库时归属当前用户，并把新笔记追加到目标文件夹的末尾。"""
        owner = self.owner
        folder: Folder | None = cast(
            "Folder | None",
            serializer.validated_data.get("folder"),
        )
        queryset = Note.objects.filter(owner=owner, folder=folder)
        with transaction.atomic():
            _lock_owner_row(owner)
            serializer.save(owner=owner, position=next_position(queryset))

    @extend_schema(
        summary="移动笔记到目标文件夹",
        request=NoteMoveSerializer,
        responses=OpenApiResponse(
            response=NoteSerializer(many=True),
            description="返回移动后的目标文件夹笔记列表。",
        ),
    )
    @action(detail=True, methods=["post"], url_path="move")
    def move(self, request: Request, pk: str | None = None) -> Response:  # noqa: ARG002 - pk 由路由注入
        """把笔记移动到目标文件夹，并按 ``ordered_ids`` 重写目标组内的顺序。

        排序范围是「目标文件夹下的全部笔记（含被移动的笔记）」；``folder_id``
        为空表示移到根目录。所有校验在事务内完成后才写入：``folder_id`` 必须
        属于当前用户，``ordered_ids`` 不得重复、必须全部属于当前用户，并且必须
        恰好是目标组的全部主键；任一条不满足都返回 400，且数据库不留任何改动。
        """
        # 笔记获取走 ``get_queryset``，他人笔记在此即 404，后续不产生任何写入。
        moved = self.get_object()
        owner = self.owner
        payload = NoteMoveSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        folder: Folder | None = payload.validated_data.get("folder")
        ordered_ids: list[int] = payload.validated_data["ordered_ids"]
        if folder is not None and folder.owner_id != owner.pk:
            raise serializers.ValidationError({"folder_id": [NOTE_MOVE_FOLDER_ERROR]})
        folder_id = None if folder is None else folder.pk

        with transaction.atomic():
            _lock_owner_row(owner)
            notes = {note.pk: note for note in Note.objects.filter(owner=owner)}
            target = notes[moved.pk]
            ensure_ordered_ids(
                ordered_ids,
                notes,
                NOTE_MOVE_MESSAGES,
                expected_ids=_note_target_group_ids(target, folder_id, notes),
            )
            target.folder_id = folder_id
            ordered = apply_positions(
                notes.values(),
                ordered_ids,
                manager=Note.objects,
                update_fields=("position", "folder"),
            )

        return Response(self.get_serializer(ordered, many=True).data)


@extend_schema_view(
    list=extend_schema(
        tags=["plugin-definitions"],
        summary="列出插件定义",
        description=PLUGIN_DEFINITION_LIST_DESCRIPTION,
        responses=OpenApiResponse(
            response=PluginDefinitionSerializer(many=True),
            description="返回全部插件定义。",
        ),
    ),
)
class PluginDefinitionViewSet(mixins.ListModelMixin, viewsets.GenericViewSet[PluginDefinition]):
    """插件定义的只读视图集。

    注册表由开发者维护，属于全局系统级数据，条目数量少且不区分用户，
    因此不分页，直接返回完整数组；客户端不得通过本接口写入任何字段。
    """

    serializer_class = PluginDefinitionSerializer
    queryset = PluginDefinition.objects.all()
    # 注册表条目少且只需稳定按 key 升序，无需筛选与排序参数，故显式清空过滤链。
    filter_backends = ()
    # 条目数量与插件数同量级，分页只会让前端多一次翻页，故整表返回。
    pagination_class = None
    # 只保留读方法：注册表写入由开发者在前端之外完成。
    http_method_names = ("get", "head", "options")


class PluginConfigView(APIView):
    """插件开关配置的集合级读写端点，仅提供列表与整作用域覆盖两种操作。

    配置天然以「作用域」为聚合单位：前端总是整块提交某个笔记/文件夹/用户下的
    开关快照，逐条增删改会留下半更新状态，因此不提供 detail 路由，改用集合级的
    PUT 做覆盖式写入。
    """

    @extend_schema(
        tags=["plugin-configs"],
        # 集合级 GET 返回数组，固定为契约中的 ``plugin_configs_list``；
        # 否则 drf-spectacular 会按非模型视图推测成 ``retrieve``。
        operation_id="plugin_configs_list",
        summary="列出插件配置",
        description=PLUGIN_CONFIG_LIST_DESCRIPTION,
        parameters=[PluginConfigQuerySerializer],
        responses=OpenApiResponse(
            response=PluginConfigSerializer(many=True),
            description="返回当前用户的插件配置数组。",
        ),
    )
    def get(self, request: Request) -> Response:
        """按可选的作用域与插件键过滤当前用户的插件配置。

        三个过滤条件互相独立，缺省时不追加任何条件；排序固定为
        「作用域类型 + 作用域主键 + 插件键」，保证同一作用域的条目聚在一起。
        """
        query = PluginConfigQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        owner = cast("User", request.user)

        queryset = PluginConfig.objects.filter(owner=owner)
        for field in ("plugin_key", "scope_type", "scope_id"):
            value = query.validated_data.get(field)
            if value is not None:
                queryset = queryset.filter(**{field: value})
        rows = queryset.order_by("scope_type", "scope_id", "plugin_key")
        return Response(PluginConfigSerializer(rows, many=True).data)

    @extend_schema(
        tags=["plugin-configs"],
        summary="批量更新某个作用域的插件配置",
        description=PLUGIN_CONFIG_UPDATE_DESCRIPTION,
        request=PluginConfigBulkUpdateSerializer,
        responses=OpenApiResponse(
            response=PluginConfigSerializer(many=True),
            description="返回该作用域更新后的插件配置数组。",
        ),
    )
    def put(self, request: Request) -> Response:
        """按单个作用域覆盖式写入插件开关。

        ``configs`` 是该作用域的完整快照：先删除该作用域现有记录再批量写入，
        请求体里未出现的插件即回到「继承上层」；``state=inherit`` 的记录也会
        落库，用于显式表达「本层不覆盖」。
        """
        payload = PluginConfigBulkUpdateSerializer(
            data=request.data,
            context={"request": request},
        )
        payload.is_valid(raise_exception=True)
        owner = cast("User", request.user)
        scope_type: str = payload.validated_data["scope_type"]
        scope_id: int | None = payload.validated_data.get("scope_id")
        configs: list[dict[str, Any]] = payload.validated_data["configs"]

        with transaction.atomic():
            PluginConfig.objects.filter(
                owner=owner,
                scope_type=scope_type,
                scope_id=scope_id,
            ).delete()
            PluginConfig.objects.bulk_create(
                [
                    PluginConfig(
                        owner=owner,
                        plugin_key=item["plugin_key"],
                        scope_type=scope_type,
                        scope_id=scope_id,
                        state=item["state"],
                    )
                    for item in configs
                ],
            )
        rows = PluginConfig.objects.filter(
            owner=owner,
            scope_type=scope_type,
            scope_id=scope_id,
        ).order_by("plugin_key")
        return Response(PluginConfigSerializer(rows, many=True).data)
