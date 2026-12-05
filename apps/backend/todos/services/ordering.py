"""待办位置分配：按状态 + 父任务分组追加。

待办的 ``position`` 是「同一用户 + 同一状态 + 同一父任务」组内的手工顺序，
顶级任务与子任务各自成组；分组查询集在此构造，通用算法见
:func:`core.services.ordering.next_position`。
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from core.services.ordering import next_position
from todos.models.todo import Todo

if TYPE_CHECKING:
    from django.contrib.auth.models import User


def next_todo_position(owner: User, status: str, parent_id: int | None) -> int:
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
