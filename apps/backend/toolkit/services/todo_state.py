"""待办状态派生的服务模块。

待办每次状态变化都要同步完成时间；重复任务被标记完成时还要把整段时间段平移到
下一次实例。序列化器的更新与视图的移动动作必须遵守同一套规则，故在此收敛：
:func:`derive_completed_at` 负责「状态 → 完成时间」，:func:`next_recurring_window`
负责「完成后滚动到下一窗口」，:func:`status_transition` 把二者组合成一次状态跃迁。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any, cast

from dateutil.rrule import rrulestr
from django.utils import timezone

from toolkit.models.todo import TODO_STATUS_DONE, TODO_STATUS_PENDING

if TYPE_CHECKING:
    from datetime import datetime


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


def status_transition(
    status_value: str,
    *,
    rule_value: str,
    starts_at: datetime | None,
    due_at: datetime | None,
) -> dict[str, Any]:
    """返回把待办状态改到 ``status_value`` 时需要写回的字段值。

    单次任务沿用「状态派生完成时间」：进入已完成记录当前时间，离开已完成清空。
    重复任务的「完成」理解为「完成本次实例」：完成时间仍记录本次时刻，整段时间段
    按规则平移到下一次并回到待处理；规则已无下一次时按普通任务完成，停在已完成。

    返回值只含需要写回的字段（含目标状态本身），调用点按各自的写入方式应用：
    序列化器并入 ``validated_data`` 后交给模型保存，视图直接赋到模型实例上再批量
    落库，从而两处共用同一套派生规则。``starts_at``/``due_at`` 的可空性由序列化器
    校验保证，非重复任务不会走到滚动分支，这里的 cast 仅用于收窄类型。
    """
    changes: dict[str, Any] = {
        "status": status_value,
        "completed_at": derive_completed_at(status_value),
    }
    if status_value != TODO_STATUS_DONE or not rule_value:
        return changes
    window = next_recurring_window(
        rule_value,
        cast("datetime", starts_at),
        cast("datetime", due_at),
    )
    if window is not None:
        changes["status"] = TODO_STATUS_PENDING
        changes["starts_at"], changes["due_at"] = window
    return changes
