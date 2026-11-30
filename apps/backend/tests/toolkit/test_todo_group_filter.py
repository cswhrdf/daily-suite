"""待办列表 ``group`` 过滤参数测试：四个时间桶及自然日/自然周边界。

语义对齐前端 ``todoTimeGroup``：逾期未完成与今天到期归 ``today``，本周内（周一
起算）归 ``week``，无截止时间归 ``inbox``，其余归 ``later``；四个桶互斥且穷尽。
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import TYPE_CHECKING

import allure
import pytest
from django.utils import timezone
from freezegun import freeze_time

from toolkit.filters import TodoFilterSet
from toolkit.models.todo import TODO_STATUS_DONE, TODO_STATUS_PENDING, Todo

if TYPE_CHECKING:
    from django.contrib.auth.models import User

pytestmark = [
    allure.epic("待办"),
    allure.feature("时间分组筛选"),
    allure.label("layer", "integration"),
    allure.severity(allure.severity_level.NORMAL),
]

# 固定「现在」为 2026-03-04（周三）12:00 UTC：本周起点是 03-02（周一）零点，
# 下周一零点是 03-09，昨天 03-03 属于本周内更早的日期。
FROZEN_NOW = "2026-03-04 12:00:00"

GROUP_NAMES = ("today", "week", "inbox", "later")


def create_todo(
    owner: User,
    title: str,
    due: datetime | None,
    *,
    done: bool = False,
) -> Todo:
    """直接经 ORM 建一条待办，只关心截止时间与是否已完成。"""
    return Todo.objects.create(
        owner=owner,
        title=title,
        status=TODO_STATUS_DONE if done else TODO_STATUS_PENDING,
        due_at=due,
        position=0,
    )


def moment(days: int, hour: int = 9, minute: int = 0) -> datetime:
    """返回以冻结时刻所在自然日为基准、偏移 ``days`` 天的本地时间点。"""
    base = timezone.localtime(timezone.now()).replace(
        hour=hour,
        minute=minute,
        second=0,
        microsecond=0,
    )
    return base + timedelta(days=days)


def grouped_ids(group: str) -> set[int]:
    """用 ``TodoFilterSet`` 直接过滤全部待办，返回命中项的主键集合。"""
    filterset = TodoFilterSet({"group": group}, queryset=Todo.objects.all())
    assert filterset.is_valid()
    return {todo.pk for todo in filterset.qs}


@pytest.mark.django_db
@freeze_time(FROZEN_NOW)
def test_today_covers_overdue_pending_and_everything_due_today(auth_user: User) -> None:
    overdue_pending = create_todo(auth_user, "昨天未完成", moment(-1))
    create_todo(auth_user, "昨天已完成", moment(-1), done=True)
    due_today_pending = create_todo(auth_user, "今天十点未完成", moment(0, hour=10))
    due_today_done = create_todo(auth_user, "今天八点已完成", moment(0, hour=8), done=True)
    create_todo(auth_user, "明天到期", moment(1))
    create_todo(auth_user, "无截止时间", None)

    # 今天已完成的待办属于 today（前端 isDueToday 先于 isDueThisWeek 判断）。
    assert grouped_ids("today") == {
        overdue_pending.pk,
        due_today_pending.pk,
        due_today_done.pk,
    }


@pytest.mark.django_db
@freeze_time(FROZEN_NOW)
def test_week_covers_rest_of_week_and_done_earlier_this_week(auth_user: User) -> None:
    done_earlier_this_week = create_todo(auth_user, "本周早些时候完成", moment(-1), done=True)
    done_at_week_start = create_todo(auth_user, "本周一零点完成", moment(-2, hour=0), done=True)
    due_tomorrow = create_todo(auth_user, "明天零点", moment(1, hour=0))
    due_week_end = create_todo(auth_user, "本周日最后一分钟", moment(4, hour=23, minute=59))
    create_todo(auth_user, "今天已完成", moment(0, hour=8), done=True)
    create_todo(auth_user, "下周一零点", moment(5, hour=0))
    create_todo(auth_user, "昨天未完成", moment(-1))

    assert grouped_ids("week") == {
        done_earlier_this_week.pk,
        done_at_week_start.pk,
        due_tomorrow.pk,
        due_week_end.pk,
    }


@pytest.mark.django_db
@freeze_time(FROZEN_NOW)
def test_inbox_only_hits_todos_without_due_at(auth_user: User) -> None:
    no_due = create_todo(auth_user, "无截止时间", None)
    create_todo(auth_user, "今天到期", moment(0, hour=10))
    create_todo(auth_user, "下周一到期", moment(5, hour=0))

    assert grouped_ids("inbox") == {no_due.pk}


@pytest.mark.django_db
@freeze_time(FROZEN_NOW)
def test_later_covers_next_week_and_done_before_this_week(auth_user: User) -> None:
    done_last_week = create_todo(auth_user, "上周已完成", moment(-3), done=True)
    due_next_week_start = create_todo(auth_user, "下周一零点", moment(5, hour=0))
    due_far = create_todo(auth_user, "下个月", moment(30))
    overdue_pending = create_todo(auth_user, "上周未完成", moment(-3))
    create_todo(auth_user, "本周已完成", moment(-1), done=True)

    later = grouped_ids("later")

    assert later == {done_last_week.pk, due_next_week_start.pk, due_far.pk}
    # 上周未完成的待办按逾期语义落在 today，而不是 later。
    assert overdue_pending.pk not in later


@pytest.mark.django_db
@freeze_time(FROZEN_NOW)
def test_four_buckets_are_mutually_exclusive_and_cover_all_todos(auth_user: User) -> None:
    create_todo(auth_user, "逾期未完成", moment(-1))
    create_todo(auth_user, "今天已完成", moment(0, hour=8), done=True)
    create_todo(auth_user, "本周早些时候完成", moment(-1), done=True)
    create_todo(auth_user, "本周内未完成", moment(2))
    create_todo(auth_user, "无截止时间", None)
    create_todo(auth_user, "上周已完成", moment(-3), done=True)
    create_todo(auth_user, "下周一", moment(5, hour=0))

    buckets = {name: grouped_ids(name) for name in GROUP_NAMES}
    all_ids = set(Todo.objects.values_list("pk", flat=True))

    assert set[int]().union(*buckets.values()) == all_ids
    # 各桶大小之和等于待办总数，说明没有任何待办被两个桶同时命中。
    assert sum(len(ids) for ids in buckets.values()) == len(all_ids)
