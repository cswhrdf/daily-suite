"""便签转待办的服务模块。

便签转待办需要「构造请求体 → 校验 → 在事务内加锁并按顶级任务分组追加位置」
一整套写入逻辑；抽成独立服务后，视图只负责取对象与解析入参，转待办的业务规则
集中在本模块，便于直接对服务写单元测试。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any, cast

from django.db import transaction

from core.services.ownership import lock_owner_row
from todos.models.todo import TODO_STATUS_PENDING, Todo
from todos.serializers import TodoSerializer
from todos.services.ordering import next_todo_position

if TYPE_CHECKING:
    from django.contrib.auth.models import User

    from stickynotes.models.sticky_note import StickyNote

# 便签标题与内容都为空时，转出的待办所用的兜底标题。
TODO_TITLE_FALLBACK = "未命名待办"


def convert_sticky_note_to_todo(
    *,
    sticky_note: StickyNote,
    owner: User,
    options: dict[str, Any],
    serializer_context: dict[str, Any],
) -> Todo:
    """把便签复制成一条待办并返回新建的待办，便签本身保留。

    ``options`` 是转待办请求体校验后的可选项（``due_at``/``priority``/``status``），
    覆盖在由便签派生的标题与描述之上；便签的标签复制到待办上，来源便签写入
    ``source_sticky_note`` 便于回查。便签转出的待办始终是顶级任务，位置按
    「状态 + 顶级任务」分组追加，整个过程在锁住用户行后完成。
    """
    # 标题为空时退化为内容摘要，两者都为空才使用兜底标题，保证待办标题非空。
    payload: dict[str, Any] = {
        "title": sticky_note.title or sticky_note.content[:50] or TODO_TITLE_FALLBACK,
        "description": sticky_note.content,
        **options,
    }
    serializer = TodoSerializer(data=payload, context=serializer_context)
    serializer.is_valid(raise_exception=True)
    status_value: str = cast("str", payload.get("status", TODO_STATUS_PENDING))

    with transaction.atomic():
        lock_owner_row(owner)
        # 便签转出的待办始终是顶级任务，父任务为空，位置按顶级任务分组追加。
        return serializer.save(
            owner=owner,
            position=next_todo_position(owner, status_value, None),
            source_sticky_note=sticky_note,
            tags=list(sticky_note.tags.all()),
        )
