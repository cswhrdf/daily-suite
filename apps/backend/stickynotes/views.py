"""便签应用的视图模块。

便签视图集沿用全局 DRF 认证与权限配置，并按归属用户过滤查询集；
共用的「按归属用户过滤 + 新建时写入归属」规则见 :mod:`core.views.base`，
整体重排的三类校验文案与位置计算分别来自 :mod:`core.services.ordering`。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any, cast

from django.db import transaction
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework.decorators import action
from rest_framework.response import Response

from core.schema import crud_schema_view
from core.services.ordering import (
    OrderingMessages,
    apply_positions,
    ensure_ordered_ids,
    next_position,
)
from core.services.ownership import lock_owner_row
from core.views.base import OwnerScopedModelViewSet
from stickynotes.filters import StickyNoteFilterSet
from stickynotes.models.sticky_note import StickyNote
from stickynotes.serializers import (
    StickyNoteConvertToTodoResultSerializer,
    StickyNoteConvertToTodoSerializer,
    StickyNoteReorderSerializer,
    StickyNoteSerializer,
)

# 临时依赖：待办模型、序列化器与位置计算仍留在 toolkit，待办拆分阶段再改为 todos 下的模块。
from toolkit.models.todo import TODO_STATUS_PENDING
from toolkit.serializers import TodoSerializer
from toolkit.views import next_todo_position

if TYPE_CHECKING:
    from django.contrib.auth.models import User
    from django.db.models import QuerySet
    from rest_framework.request import Request
    from rest_framework.serializers import BaseSerializer

# 便签列表的默认排序：置顶在前，同组内按手工位置升序。
STICKY_NOTE_DEFAULT_ORDERING: tuple[str, ...] = ("-is_pinned", "position")

# 便签标题与内容都为空时，转出的待办所用的兜底标题。
TODO_TITLE_FALLBACK = "未命名待办"

# 便签整体重排的三条校验文案：与既有接口错误提示逐字一致，前端按文案区分原因。
STICKY_NOTE_REORDER_MESSAGES = OrderingMessages(
    duplicate="ordered_ids 中不能包含重复的便签 ID。",
    foreign="ordered_ids 中存在不属于当前用户的便签 ID。",
    incomplete="ordered_ids 必须包含当前用户的全部未归档便签。",
)


def _next_sticky_note_position(owner: User) -> int:
    """返回该用户追加一条便签时应使用的 ``position``，空集合从 0 开始。

    便签的 ``position`` 只是「同一用户全部未归档便签」内的手工顺序，没有状态
    与父任务维度；分组查询集在此构造，通用算法见 :func:`core.services.ordering.next_position`。
    """
    return next_position(StickyNote.objects.filter(owner=owner))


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
            lock_owner_row(owner)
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
            lock_owner_row(owner)
            # 便签转出的待办始终是顶级任务，父任务为空，位置按顶级任务分组追加。
            todo = serializer.save(
                owner=owner,
                position=next_todo_position(owner, status_value, None),
                source_sticky_note=note,
                tags=list(note.tags.all()),
            )
        result = {"sticky_note": note, "todo": todo}
        return Response(StickyNoteConvertToTodoResultSerializer(result).data)
