"""待办应用的视图模块。

待办视图集沿用全局 DRF 认证与权限配置，并按归属用户过滤查询集；
共用的「按归属用户过滤 + 新建时写入归属」规则见 :mod:`core.views.base`，
整体重排的三类校验文案与位置计算分别来自 :mod:`core.services.ordering`
与 :mod:`todos.services.ordering`。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, cast

from django.db import transaction
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework.decorators import action
from rest_framework.response import Response

from core.schema import crud_schema_view
from core.services.ordering import OrderingMessages, apply_positions, ensure_ordered_ids
from core.services.ownership import lock_owner_row
from core.views.base import OwnerScopedModelViewSet
from todos.filters import TodoFilterSet
from todos.models.todo import TODO_STATUS_PENDING, Todo
from todos.serializers import TodoMoveSerializer, TodoSerializer, ensure_one_level_parent
from todos.services.ordering import next_todo_position
from todos.services.todo_state import status_transition

if TYPE_CHECKING:
    from rest_framework.request import Request
    from rest_framework.serializers import BaseSerializer

# 待办列表的默认排序：先按状态分组，组内按手工位置升序。
TODO_DEFAULT_ORDERING: tuple[str, ...] = ("status", "position")

# 待办移动的三条校验文案：逐字保留，与移动接口的错误提示一致。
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
            lock_owner_row(owner)
            serializer.save(
                owner=owner,
                position=next_todo_position(owner, status_value, parent_id),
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
            lock_owner_row(owner)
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
