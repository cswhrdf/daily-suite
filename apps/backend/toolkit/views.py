"""toolkit 应用的视图模块。

业务视图集按功能模块分组，在各实体落地时逐个加入本模块；
认证与权限沿用全局 DRF 配置，本模块不覆盖认证类。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any, cast

from django.db import transaction
from django.db.models import Max
from drf_spectacular.utils import OpenApiResponse, extend_schema, extend_schema_view
from rest_framework import serializers, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from toolkit.filters import EventFilterSet, StickyNoteFilterSet, TodoFilterSet
from toolkit.models.event import Event
from toolkit.models.sticky_note import StickyNote
from toolkit.models.tag import Tag
from toolkit.models.todo import TODO_STATUS_DONE, TODO_STATUS_PENDING, Todo
from toolkit.serializers import (
    EventSerializer,
    StickyNoteConvertToTodoResultSerializer,
    StickyNoteConvertToTodoSerializer,
    StickyNoteReorderSerializer,
    StickyNoteSerializer,
    TagSerializer,
    TodoMoveSerializer,
    TodoSerializer,
    derive_completed_at,
    ensure_one_level_parent,
    next_recurring_window,
)

if TYPE_CHECKING:
    from datetime import datetime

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


def _lock_owner_row(owner: User) -> None:
    """在事务内锁住当前用户行，串行化同一用户的排序位置分配。

    便签与待办的 ``position`` 都由「当前最大值 + 1」算出，同一用户并发新建时
    两个请求可能读到同一个最大值而抢到相同位置；锁住用户行后位置分配按用户串行，
    不同用户之间互不阻塞。
    """
    type(owner).objects.select_for_update().get(pk=owner.pk)


def _next_sticky_note_position(owner: User) -> int:
    """返回该用户追加一条便签时应使用的 ``position``，空集合从 0 开始。

    便签的 ``position`` 只是「同一用户全部未归档便签」内的手工顺序，没有状态
    与父任务维度；待办的分组语义见 ``_next_todo_position``。
    """
    highest = StickyNote.objects.filter(owner=owner).aggregate(highest=Max("position"))["highest"]
    return 0 if highest is None else int(highest) + 1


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
    highest = queryset.aggregate(highest=Max("position"))["highest"]
    return 0 if highest is None else int(highest) + 1


@extend_schema_view(
    list=extend_schema(
        summary="列出标签",
        responses=OpenApiResponse(
            response=TagSerializer(many=True),
            description="分页返回当前用户的标签列表。",
        ),
    ),
    create=extend_schema(
        summary="新建标签",
        responses=OpenApiResponse(response=TagSerializer, description="返回新建的标签。"),
    ),
    retrieve=extend_schema(
        summary="获取标签详情",
        responses=OpenApiResponse(response=TagSerializer, description="返回指定标签。"),
    ),
    update=extend_schema(
        summary="整体更新标签",
        responses=OpenApiResponse(response=TagSerializer, description="返回更新后的标签。"),
    ),
    partial_update=extend_schema(
        summary="局部更新标签",
        responses=OpenApiResponse(response=TagSerializer, description="返回更新后的标签。"),
    ),
    destroy=extend_schema(
        summary="删除标签",
        responses={
            204: OpenApiResponse(
                response=None,
                description="标签已删除，关联的便签、待办、日程不受影响。",
            ),
        },
    ),
)
class TagViewSet(viewsets.ModelViewSet[Tag]):
    """全局标签的增删改查视图集。

    查询集始终按当前登录用户过滤，因此访问他人的标签在取对象阶段即返回 404，
    不依赖额外的对象级权限类。
    """

    serializer_class = TagSerializer
    # 空查询集仅用于 schema 生成时推导模型与路径参数类型；
    # 实际查询始终由 ``get_queryset`` 按当前用户提供。
    queryset = Tag.objects.none()
    search_fields = ("name",)
    ordering_fields = ("name", "created_at")
    # 未显式传 ordering 时默认按名称升序，保证列表顺序稳定。
    ordering = ("name",)

    def get_queryset(self) -> QuerySet[Tag]:
        """只返回当前登录用户拥有的标签。"""
        # 全局 ``IsAuthenticated`` 已保证存在登录用户，这里的 cast 仅用于收窄类型。
        owner = cast("User", self.request.user)
        return Tag.objects.filter(owner=owner)

    def perform_create(self, serializer: BaseSerializer[Tag]) -> None:
        """落库时把标签归属设为当前登录用户。"""
        serializer.save(owner=self.request.user)


@extend_schema_view(
    list=extend_schema(
        summary="列出便签",
        responses=OpenApiResponse(
            response=StickyNoteSerializer(many=True),
            description="分页返回当前用户的便签列表。",
        ),
    ),
    create=extend_schema(
        summary="新建便签",
        responses=OpenApiResponse(response=StickyNoteSerializer, description="返回新建的便签。"),
    ),
    retrieve=extend_schema(
        summary="获取便签详情",
        responses=OpenApiResponse(response=StickyNoteSerializer, description="返回指定便签。"),
    ),
    update=extend_schema(
        summary="整体更新便签",
        responses=OpenApiResponse(response=StickyNoteSerializer, description="返回更新后的便签。"),
    ),
    partial_update=extend_schema(
        summary="局部更新便签",
        responses=OpenApiResponse(response=StickyNoteSerializer, description="返回更新后的便签。"),
    ),
    destroy=extend_schema(
        summary="删除便签",
        responses={
            204: OpenApiResponse(
                response=None,
                description="便签已删除，关联标签与来源记录的引用不受影响。",
            ),
        },
    ),
)
class StickyNoteViewSet(viewsets.ModelViewSet[StickyNote]):
    """便签的增删改查视图集，附带整体重排与转待办两个动作。

    查询集始终按当前登录用户过滤，访问他人便签在取对象阶段即返回 404；
    列表未显式指定归档条件时只返回未归档便签，归档分组需带 ``is_archived=true``。
    """

    serializer_class = StickyNoteSerializer
    # 空查询集仅用于 schema 生成时推导模型与路径参数类型；
    # 实际查询始终由 ``get_queryset`` 按当前用户提供。
    queryset = StickyNote.objects.none()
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
        # 全局 ``IsAuthenticated`` 已保证存在登录用户，这里的 cast 仅用于收窄类型。
        owner = cast("User", self.request.user)
        queryset = StickyNote.objects.filter(owner=owner)
        # 列表未显式传归档条件时补上「未归档」，保持列表页默认只展示活跃便签；
        # 详情、更新、删除等动作保留全部便签，否则归档便签无法被恢复或删除。
        if self.action == "list" and self.request.query_params.get("is_archived") is None:
            queryset = queryset.filter(is_archived=False)
        return queryset

    def perform_create(self, serializer: BaseSerializer[StickyNote]) -> None:
        """落库时归属当前用户，并把新便签追加到该用户便签的末尾。"""
        owner = cast("User", self.request.user)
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
        owner = cast("User", request.user)
        payload = StickyNoteReorderSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        ordered_ids: list[int] = payload.validated_data["ordered_ids"]

        active_notes = StickyNote.objects.filter(owner=owner, is_archived=False)
        notes = {note.pk: note for note in active_notes}

        with transaction.atomic():
            _ensure_reorderable(ordered_ids, list(notes))
            for index, note_id in enumerate(ordered_ids):
                notes[note_id].position = index
            StickyNote.objects.bulk_update(list(notes.values()), ["position"])

        ordered_notes = [notes[note_id] for note_id in ordered_ids]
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
        owner = cast("User", request.user)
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


@extend_schema_view(
    list=extend_schema(
        summary="列出待办",
        responses=OpenApiResponse(
            response=TodoSerializer(many=True),
            description="分页返回当前用户的待办列表。",
        ),
    ),
    create=extend_schema(
        summary="新建待办",
        responses=OpenApiResponse(response=TodoSerializer, description="返回新建的待办。"),
    ),
    retrieve=extend_schema(
        summary="获取待办详情",
        responses=OpenApiResponse(response=TodoSerializer, description="返回指定待办。"),
    ),
    update=extend_schema(
        summary="整体更新待办",
        responses=OpenApiResponse(response=TodoSerializer, description="返回更新后的待办。"),
    ),
    partial_update=extend_schema(
        summary="局部更新待办",
        responses=OpenApiResponse(response=TodoSerializer, description="返回更新后的待办。"),
    ),
    destroy=extend_schema(
        summary="删除待办",
        responses={
            204: OpenApiResponse(
                response=None,
                description="待办已删除，其子任务的指向上级引用随之解除。",
            ),
        },
    ),
)
class TodoViewSet(viewsets.ModelViewSet[Todo]):
    """待办的增删改查视图集，附带跨状态列的移动动作。

    查询集始终按当前登录用户过滤，访问他人待办在取对象阶段即返回 404；
    ``position`` 是「状态 + 父任务」组内的手工顺序，新建时追加到对应组的末尾，
    顶级任务（``parent`` 为空）与各父任务下的子任务分开排序。
    """

    serializer_class = TodoSerializer
    # 空查询集仅用于 schema 生成时推导模型与路径参数类型；
    # 实际查询始终由 ``get_queryset`` 按当前用户提供。
    queryset = Todo.objects.none()
    filterset_class = TodoFilterSet
    # 显式白名单：只允许按这四个字段排序，避免客户端借助任意字段探测内部结构。
    ordering_fields = ("position", "created_at", "due_at", "priority")
    ordering = TODO_DEFAULT_ORDERING

    def get_queryset(self) -> QuerySet[Todo]:
        """只返回当前登录用户拥有的待办。"""
        # 全局 ``IsAuthenticated`` 已保证存在登录用户，这里的 cast 仅用于收窄类型。
        owner = cast("User", self.request.user)
        return Todo.objects.filter(owner=owner)

    def perform_create(self, serializer: BaseSerializer[Todo]) -> None:
        """落库时归属当前用户，并把新待办追加到对应「状态 + 父任务」组的末尾。"""
        owner = cast("User", self.request.user)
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
        owner = cast("User", request.user)
        payload = TodoMoveSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        status_value: str = payload.validated_data["status"]
        ordered_ids: list[int] = payload.validated_data["ordered_ids"]

        with transaction.atomic():
            _lock_owner_row(owner)
            todos = {todo.pk: todo for todo in Todo.objects.filter(owner=owner)}
            _ensure_movable(moved, status_value, ordered_ids, todos)
            for index, todo_id in enumerate(ordered_ids):
                todos[todo_id].position = index
            target = todos[moved.pk]
            # 状态真正发生变化时才重写完成时间：在同一列内挪动不刷新完成时间。
            if target.status != status_value:
                target.status = status_value
                target.completed_at = derive_completed_at(status_value)
                # 重复任务被拖进已完成等同于「完成本次实例」：滚动到下一次并回到待处理；
                # 规则已无下一次时保持已完成，与更新接口的语义保持一致。
                if status_value == TODO_STATUS_DONE and target.rrule:
                    window = next_recurring_window(
                        target.rrule,
                        cast("datetime", target.starts_at),
                        cast("datetime", target.due_at),
                    )
                    if window is not None:
                        target.status = TODO_STATUS_PENDING
                        target.starts_at, target.due_at = window
            Todo.objects.bulk_update(
                list(todos.values()),
                ["position", "status", "completed_at", "starts_at", "due_at"],
            )

        ordered = [todos[todo_id] for todo_id in ordered_ids]
        return Response(self.get_serializer(ordered, many=True).data)


@extend_schema_view(
    list=extend_schema(
        summary="列出日程",
        responses=OpenApiResponse(
            response=EventSerializer(many=True),
            description="分页返回当前用户的日程列表。",
        ),
    ),
    create=extend_schema(
        summary="新建日程",
        responses=OpenApiResponse(response=EventSerializer, description="返回新建的日程。"),
    ),
    retrieve=extend_schema(
        summary="获取日程详情",
        responses=OpenApiResponse(response=EventSerializer, description="返回指定日程。"),
    ),
    update=extend_schema(
        summary="整体更新日程",
        responses=OpenApiResponse(response=EventSerializer, description="返回更新后的日程。"),
    ),
    partial_update=extend_schema(
        summary="局部更新日程",
        responses=OpenApiResponse(response=EventSerializer, description="返回更新后的日程。"),
    ),
    destroy=extend_schema(
        summary="删除日程",
        responses={
            204: OpenApiResponse(
                response=None,
                description="日程已删除，日历中的对应标记随之移除。",
            ),
        },
    ),
)
class EventViewSet(viewsets.ModelViewSet[Event]):
    """日程的增删改查视图集。

    查询集始终按当前登录用户过滤，访问他人日程在取对象阶段即返回 404；
    列表支持标签、关键字与时间范围（相交语义）筛选，默认按开始时间升序。
    本期只提供 CRUD 与范围查询，不设自定义动作。
    """

    serializer_class = EventSerializer
    # 空查询集仅用于 schema 生成时推导模型与路径参数类型；
    # 实际查询始终由 ``get_queryset`` 按当前用户提供。
    queryset = Event.objects.none()
    filterset_class = EventFilterSet
    # 显式白名单：只允许按这三个字段排序，避免客户端借助任意字段探测内部结构。
    ordering_fields = ("starts_at", "created_at", "updated_at")
    ordering = EVENT_DEFAULT_ORDERING

    def get_queryset(self) -> QuerySet[Event]:
        """只返回当前登录用户拥有的日程。"""
        # 全局 ``IsAuthenticated`` 已保证存在登录用户，这里的 cast 仅用于收窄类型。
        owner = cast("User", self.request.user)
        return Event.objects.filter(owner=owner)

    def perform_create(self, serializer: BaseSerializer[Event]) -> None:
        """落库时把日程归属设为当前登录用户。"""
        serializer.save(owner=self.request.user)


def _ensure_reorderable(ordered_ids: list[int], owned_ids: list[int]) -> None:
    """校验重排入参：不得重复、数量须与当前集合一致、且全部属于当前用户。

    ``owned_ids`` 是当前用户未归档便签的主键集合，校验顺序固定为
    「重复 → 数量 → 归属」，让前端能按不同错误提示定位问题。
    """
    if len(set(ordered_ids)) != len(ordered_ids):
        msg = "ordered_ids 中不能包含重复的便签 ID。"
        raise serializers.ValidationError(msg)
    if len(ordered_ids) != len(owned_ids):
        msg = "ordered_ids 必须包含当前用户的全部未归档便签。"
        raise serializers.ValidationError(msg)
    if set(ordered_ids) != set(owned_ids):
        msg = "ordered_ids 中存在不属于当前用户的便签 ID。"
        raise serializers.ValidationError(msg)


def _ensure_movable(
    moved: Todo,
    status_value: str,
    ordered_ids: list[int],
    todos: dict[int, Todo],
) -> None:
    """校验移动入参：ID 不得重复、必须属于当前用户，且恰为目标组的全部待办。

    ``todos`` 是当前用户的全部待办（按主键索引）。目标组由「已处于目标状态、
    且与被移动待办同父任务（顶级任务即 ``parent_id`` 为空）的待办」加上
    「被移动的待办」构成，与前端看板/子任务列表的排序范围一致，这样从别的列
    拖进目标组、列内重排、子任务重排共用同一套校验。
    """
    if len(set(ordered_ids)) != len(ordered_ids):
        msg = "ordered_ids 中不能包含重复的待办 ID。"
        raise serializers.ValidationError(msg)
    if any(todo_id not in todos for todo_id in ordered_ids):
        msg = "ordered_ids 中存在不属于当前用户的待办 ID。"
        raise serializers.ValidationError(msg)
    expected = {
        todo.pk
        for todo in todos.values()
        if todo.pk == moved.pk
        or (todo.status == status_value and todo.parent_id == moved.parent_id)
    }
    if set(ordered_ids) != expected:
        msg = "ordered_ids 必须包含目标状态列下的全部待办。"
        raise serializers.ValidationError(msg)
