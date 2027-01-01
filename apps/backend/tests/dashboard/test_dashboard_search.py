"""首页聚合与全局搜索接口测试。

覆盖参数校验与缺省回退、跨日与时区边界、逾期合并、最近便签上限与归档排除、
月历标记、搜索的关键字长度与类型白名单、分组裁剪、查询数恒定与跨用户隔离。
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Any, cast

import allure
import pytest
from django.contrib.auth.models import User
from django.urls import reverse
from django.utils import timezone
from freezegun import freeze_time
from rest_framework.test import APIClient

from events.models.event import Event
from notes.models.note import Note
from stickynotes.models.sticky_note import StickyNote
from tags.models.tag import TAG_COLOR_CHOICES, Tag
from todos.models.todo import TODO_STATUS_DONE, TODO_STATUS_PENDING, Todo

if TYPE_CHECKING:
    from pytest_django.fixtures import DjangoAssertNumQueries

pytestmark = [
    allure.epic("聚合与搜索"),
    allure.feature("首页聚合与全局搜索"),
    allure.label("layer", "integration"),
    allure.severity(allure.severity_level.NORMAL),
]

# 响应 JSON 的通用形状：键固定为字符串，值随字段而变，测试内直接按路径断言。
type JsonObject = dict[str, Any]

TAG_COLOR = TAG_COLOR_CHOICES[0]
UTC_TZ = "UTC"
SHANGHAI_TZ = "Asia/Shanghai"


def at(day: int = 15, hour: int = 9, minute: int = 0) -> datetime:
    """构造 2026 年 3 月的 UTC 时刻，便于表达自然日边界。"""
    return datetime(2026, 3, day, hour, minute, tzinfo=UTC)


def create_todo(
    owner: User,
    *,
    title: str = "待办",
    due_at: datetime | None = None,
    status: str = TODO_STATUS_PENDING,
) -> Todo:
    """直接经 ORM 建一条待办，供需要预置数据的用例复用。"""
    return Todo.objects.create(owner=owner, title=title, status=status, position=0, due_at=due_at)


def create_event(  # noqa: PLR0913 - 测试预置数据，逐个字段可读性优先
    owner: User,
    *,
    title: str = "日程",
    description: str = "",
    location: str = "",
    starts_at: datetime | None = None,
    ends_at: datetime | None = None,
) -> Event:
    """直接经 ORM 建一条日程，供需要预置数据的用例复用。"""
    return Event.objects.create(
        owner=owner,
        title=title,
        description=description,
        location=location,
        starts_at=starts_at or at(),
        ends_at=ends_at or at(15, 10),
    )


def create_note(
    owner: User,
    *,
    title: str = "",
    content: str = "",
    is_archived: bool = False,
    position: int = 0,
) -> StickyNote:
    """直接经 ORM 建一条便签，供需要预置数据的用例复用。"""
    return StickyNote.objects.create(
        owner=owner,
        title=title,
        content=content,
        position=position,
        is_archived=is_archived,
    )


def create_tag(owner: User, name: str = "工作") -> Tag:
    """直接经 ORM 建一条标签。"""
    return Tag.objects.create(owner=owner, name=name, color=TAG_COLOR)


def create_markdown_note(
    owner: User,
    *,
    title: str = "笔记",
    content_text: str = "",
) -> Note:
    """直接经 ORM 建一条笔记；搜索只读 ``content_text``，故预置索引文本即可。"""
    return Note.objects.create(
        owner=owner,
        title=title,
        content_md="# 内容",
        content_text=content_text,
        position=0,
    )


def create_other_user(username: str = "stranger") -> User:
    """创建另一名用户，用于验证跨用户隔离。"""
    return User.objects.create_user(username=username, password="pw")  # noqa: S106 - 测试专用口令


def get_dashboard(client: APIClient, **params: str) -> JsonObject:
    """请求首页聚合接口并返回 JSON 结果，断言状态码为 200。"""
    response = client.get(reverse("dashboard"), params)
    assert response.status_code == 200
    return cast("JsonObject", response.json())


def get_search(client: APIClient, data: JsonObject) -> JsonObject:
    """请求全局搜索接口并返回 JSON 结果，断言状态码为 200。"""
    response = client.get(reverse("search"), data)
    assert response.status_code == 200
    return cast("JsonObject", response.json())


# ---------- 首页聚合：参数校验与缺省回退 ----------


@pytest.mark.django_db
def test_dashboard_requires_authentication() -> None:
    response = APIClient().get(reverse("dashboard"))

    assert response.status_code == 401


@pytest.mark.django_db
def test_dashboard_rejects_invalid_date(auth_client: APIClient) -> None:
    response = auth_client.get(reverse("dashboard"), {"date": "2026-03-32"})

    assert response.status_code == 400
    assert response.json()["date"] == ["日期格式不正确，请使用 YYYY-MM-DD 格式。"]


@pytest.mark.django_db
def test_dashboard_rejects_invalid_timezone(auth_client: APIClient) -> None:
    response = auth_client.get(reverse("dashboard"), {"timezone": "Mars/Olympus"})

    assert response.status_code == 400
    assert "时区名无法识别" in response.json()["timezone"][0]


@pytest.mark.django_db
@freeze_time("2026-03-15T12:00:00+00:00")
def test_dashboard_defaults_to_today_in_configured_timezone(auth_client: APIClient) -> None:
    payload = get_dashboard(auth_client)

    # 缺省时区取 settings.TIME_ZONE（UTC），缺省日期取该时区内的当天。
    assert payload["date"] == "2026-03-15"
    assert payload["today_todos"] == []
    assert payload["today_events"] == []
    assert payload["recent_sticky_notes"] == []
    assert len(payload["mini_calendar"]) == 31


# ---------- 首页聚合：待办与日程 ----------


@pytest.mark.django_db
def test_dashboard_today_todos_merge_overdue_and_exclude_completed(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    tag = create_tag(auth_user)
    create_todo(auth_user, title="逾期任务", due_at=at(10, 5))
    due_today = create_todo(auth_user, title="今天到期", due_at=at(15, 5))
    due_today.tags.add(tag)
    # 当天到期不区分状态：今天已完成的任务仍属于「当天到期」，并在月历上计入已完成标记。
    create_todo(auth_user, title="今天已完成", due_at=at(15, 6), status=TODO_STATUS_DONE)
    create_todo(auth_user, title="已完成逾期", due_at=at(10, 5), status=TODO_STATUS_DONE)
    create_todo(auth_user, title="未来任务", due_at=at(20, 5))

    payload = get_dashboard(auth_client, date="2026-03-15", timezone=UTC_TZ)

    # 逾期项排在当天到期项之前：两者共用一次按 due_at 升序的查询。
    assert [item["title"] for item in payload["today_todos"]] == [
        "逾期任务",
        "今天到期",
        "今天已完成",
    ]
    assert payload["today_todos"][1]["tags"] == [
        {"id": tag.pk, "name": tag.name, "color": tag.color},
    ]


@pytest.mark.django_db
def test_dashboard_today_events_include_cross_midnight_event(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    create_event(auth_user, title="跨夜日程", starts_at=at(15, 23), ends_at=at(16, 1))

    for target in ("2026-03-15", "2026-03-16"):
        payload = get_dashboard(auth_client, date=target, timezone=UTC_TZ)
        assert [item["title"] for item in payload["today_events"]] == ["跨夜日程"]

    payload = get_dashboard(auth_client, date="2026-03-17", timezone=UTC_TZ)
    assert payload["today_events"] == []


@pytest.mark.django_db
def test_dashboard_timezone_shifts_day_boundary(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    # UTC 20:00 的日程在东八区属于次日 04:00，切换时区后归属随之前移一天。
    create_event(auth_user, title="晚间日程", starts_at=at(15, 20), ends_at=at(15, 21))

    utc_payload = get_dashboard(auth_client, date="2026-03-15", timezone=UTC_TZ)
    assert len(utc_payload["today_events"]) == 1

    shanghai_today = get_dashboard(auth_client, date="2026-03-15", timezone=SHANGHAI_TZ)
    assert shanghai_today["today_events"] == []

    shanghai_next_day = get_dashboard(auth_client, date="2026-03-16", timezone=SHANGHAI_TZ)
    assert len(shanghai_next_day["today_events"]) == 1


@pytest.mark.django_db
def test_dashboard_recent_sticky_notes_limit_and_archive_exclusion(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    now = timezone.now()
    for index in range(7):
        note = create_note(auth_user, title=f"便签{index}", position=index)
        StickyNote.objects.filter(pk=note.pk).update(updated_at=now - timedelta(minutes=index))
    archived = create_note(auth_user, title="归档便签", is_archived=True, position=9)
    StickyNote.objects.filter(pk=archived.pk).update(updated_at=now + timedelta(minutes=1))

    payload = get_dashboard(auth_client, date="2026-03-15")

    # 归档便签虽然更新更晚，但不在首页展示；上限 5 条按更新时间倒序截断。
    assert [item["title"] for item in payload["recent_sticky_notes"]] == [
        "便签0",
        "便签1",
        "便签2",
        "便签3",
        "便签4",
    ]


@pytest.mark.django_db
def test_dashboard_mini_calendar_marks_events_and_due_todos(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    create_event(auth_user, title="跨夜日程", starts_at=at(15, 23), ends_at=at(16, 1))
    # 月末日程跨到次日凌晨：4 月 1 日不属于本月，只能标记 3 月 31 日。
    create_event(
        auth_user,
        title="月末日程",
        starts_at=at(31, 20),
        ends_at=datetime(2026, 4, 1, 2, tzinfo=UTC),
    )
    create_todo(auth_user, title="20日待办", due_at=at(20, 5))
    create_todo(auth_user, title="21日已完成", due_at=at(21, 5), status=TODO_STATUS_DONE)

    payload = get_dashboard(auth_client, date="2026-03-15", timezone=UTC_TZ)
    calendar_days = payload["mini_calendar"]

    assert len(calendar_days) == 31
    assert calendar_days[0] == {
        "date": "2026-03-01",
        "has_events": False,
        "has_due_todos": False,
        "has_completed_todos": False,
    }
    assert calendar_days[-1]["date"] == "2026-03-31"
    days = {item["date"]: item for item in calendar_days}
    assert days["2026-03-15"]["has_events"] is True
    assert days["2026-03-16"]["has_events"] is True
    assert days["2026-03-17"]["has_events"] is False
    assert days["2026-03-31"]["has_events"] is True
    assert days["2026-03-20"]["has_due_todos"] is True
    assert days["2026-03-20"]["has_completed_todos"] is False
    # 已完成待办只计入已完成标记，不再计入未完成待办标记。
    assert days["2026-03-21"]["has_due_todos"] is False
    assert days["2026-03-21"]["has_completed_todos"] is True
    assert days["2026-03-20"]["has_events"] is False


@pytest.mark.django_db
def test_dashboard_mini_calendar_marks_completed_day_and_next_occurrence(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    # 重复任务完成后滚动到下一次：完成时刻 10 日留下已完成标记，滚动后的下一次
    # 到期日 11 日留下未完成待办标记。
    Todo.objects.create(
        owner=auth_user,
        title="每日重复",
        status=TODO_STATUS_PENDING,
        position=0,
        starts_at=at(10, 8),
        due_at=at(11, 9),
        rrule="FREQ=DAILY;INTERVAL=1",
        completed_at=at(10, 9),
    )
    # 无截止时间的待办完成于当天：没有到期日，只在完成日留下已完成标记。
    Todo.objects.create(
        owner=auth_user,
        title="无截止时间",
        status=TODO_STATUS_DONE,
        position=0,
        completed_at=at(12, 9),
    )
    # 下月到期但本月完成：到期日不在本月不产生标记，完成日 13 日留下已完成标记。
    Todo.objects.create(
        owner=auth_user,
        title="提前完成",
        status=TODO_STATUS_DONE,
        position=0,
        due_at=datetime(2026, 4, 2, 9, tzinfo=UTC),
        completed_at=at(13, 9),
    )

    payload = get_dashboard(auth_client, date="2026-03-15", timezone=UTC_TZ)
    days = {item["date"]: item for item in payload["mini_calendar"]}

    assert days["2026-03-10"]["has_completed_todos"] is True
    assert days["2026-03-10"]["has_due_todos"] is False
    assert days["2026-03-11"]["has_due_todos"] is True
    assert days["2026-03-11"]["has_completed_todos"] is False
    assert days["2026-03-12"]["has_completed_todos"] is True
    assert days["2026-03-12"]["has_due_todos"] is False
    assert days["2026-03-13"]["has_completed_todos"] is True
    assert days["2026-03-13"]["has_due_todos"] is False


@pytest.mark.django_db
def test_dashboard_uses_constant_query_count(
    auth_client: APIClient,
    auth_user: User,
    django_assert_num_queries: DjangoAssertNumQueries,
) -> None:
    tag = create_tag(auth_user)
    create_note(auth_user, title="便签").tags.add(tag)
    create_todo(auth_user, title="待办", due_at=at(15, 5)).tags.add(tag)
    create_event(auth_user, title="日程", starts_at=at(15, 9), ends_at=at(15, 10)).tags.add(tag)

    # 四块数据各一次查询，其中三块各多一次标签预取，合计 8 次，与数据条数无关。
    with django_assert_num_queries(8):
        response = auth_client.get(reverse("dashboard"), {"date": "2026-03-15"})

    assert response.status_code == 200


@pytest.mark.django_db
def test_dashboard_isolates_other_users_data(
    auth_client: APIClient,
    auth_user: User,  # noqa: ARG001 - 依赖夹具创建并认证当前用户
) -> None:
    stranger = create_other_user()
    create_todo(stranger, title="他人待办", due_at=at(15, 5))
    create_event(stranger, title="他人日程", starts_at=at(15, 9), ends_at=at(15, 10))
    create_note(stranger, title="他人便签")

    payload = get_dashboard(auth_client, date="2026-03-15")

    assert payload["today_todos"] == []
    assert payload["today_events"] == []
    assert payload["recent_sticky_notes"] == []
    assert all(
        item["has_events"] is False
        and item["has_due_todos"] is False
        and item["has_completed_todos"] is False
        for item in payload["mini_calendar"]
    )


# ---------- 全局搜索：参数校验 ----------


@pytest.mark.django_db
def test_search_requires_authentication() -> None:
    response = APIClient().get(reverse("search"), {"q": "家庭"})

    assert response.status_code == 401


@pytest.mark.django_db
def test_search_rejects_keyword_shorter_than_two_characters(auth_client: APIClient) -> None:
    response = auth_client.get(reverse("search"), {"q": "家"})

    assert response.status_code == 400
    assert "至少 2 个字符" in response.json()["q"][0]
    assert auth_client.get(reverse("search"), {"q": "家庭"}).status_code == 200


@pytest.mark.django_db
def test_search_rejects_unknown_type(auth_client: APIClient) -> None:
    response = auth_client.get(reverse("search"), {"q": "家庭", "types": "todo,folder"})

    assert response.status_code == 400
    assert "仅支持 sticky_note、todo、event、note" in response.json()["types"][0]


# ---------- 全局搜索：匹配与分组 ----------


@pytest.mark.django_db
def test_search_returns_four_groups_with_matches(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    create_note(auth_user, title="家庭采购清单", content="牛奶与鸡蛋")
    create_todo(auth_user, title="家庭聚餐食材")
    create_event(auth_user, title="周末安排", description="家庭聚餐")
    create_markdown_note(auth_user, title="家庭记账", content_text="本月家庭开支")
    create_note(auth_user, title="与搜索无关的便签")

    payload = get_search(auth_client, {"q": "家庭"})

    assert set(payload) == {"sticky_notes", "todos", "events", "notes"}
    assert [item["title"] for item in payload["sticky_notes"]["items"]] == ["家庭采购清单"]
    assert payload["sticky_notes"]["total"] == 1
    assert [item["title"] for item in payload["todos"]["items"]] == ["家庭聚餐食材"]
    assert payload["todos"]["total"] == 1
    assert [item["title"] for item in payload["events"]["items"]] == ["周末安排"]
    assert payload["events"]["total"] == 1
    assert [item["title"] for item in payload["notes"]["items"]] == ["家庭记账"]
    assert payload["notes"]["total"] == 1


@pytest.mark.django_db
def test_search_matches_sticky_note_content_and_event_location(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    create_note(auth_user, title="随手记", content="记得预约家庭医生")
    create_event(auth_user, title="季度会议", location="家庭会议室")

    payload = get_search(auth_client, {"q": "家庭"})

    assert payload["sticky_notes"]["total"] == 1
    assert payload["events"]["total"] == 1
    assert payload["todos"]["total"] == 0


@pytest.mark.django_db
def test_search_limits_type_subset(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    create_note(auth_user, title="家庭便签")
    create_todo(auth_user, title="家庭待办")
    create_event(auth_user, title="家庭日程")
    create_markdown_note(auth_user, title="家庭笔记")

    payload = get_search(auth_client, {"q": "家庭", "types": "todo"})

    assert payload["todos"]["total"] == 1
    assert payload["sticky_notes"] == {"items": [], "total": 0}
    assert payload["events"] == {"items": [], "total": 0}
    assert payload["notes"] == {"items": [], "total": 0}


@pytest.mark.django_db
def test_search_matches_note_content_text_only(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    # Markdown 源里有关键字、索引文本里没有：不应命中（搜索只看 ``content_text``）。
    Note.objects.create(owner=auth_user, title="随手记", content_md="# 家庭计划", position=0)
    create_markdown_note(auth_user, title="会议纪要", content_text="讨论家庭预算")

    payload = get_search(auth_client, {"q": "家庭", "types": "note"})

    assert payload["notes"]["total"] == 1
    assert [item["title"] for item in payload["notes"]["items"]] == ["会议纪要"]
    assert payload["sticky_notes"] == {"items": [], "total": 0}
    assert payload["todos"] == {"items": [], "total": 0}
    assert payload["events"] == {"items": [], "total": 0}


@pytest.mark.django_db
def test_search_returns_empty_groups_when_nothing_matches(auth_client: APIClient) -> None:
    payload = get_search(auth_client, {"q": "没有任何记录"})

    for group in ("sticky_notes", "todos", "events", "notes"):
        assert payload[group] == {"items": [], "total": 0}


@pytest.mark.django_db
def test_search_caps_items_but_reports_full_total(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    for index in range(25):
        create_todo(auth_user, title=f"家庭事项{index}")

    payload = get_search(auth_client, {"q": "家庭", "types": "todo"})

    assert payload["todos"]["total"] == 25
    assert len(payload["todos"]["items"]) == 20


@pytest.mark.django_db
def test_search_accepts_repeated_and_blank_types(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    create_note(auth_user, title="家庭便签")
    create_todo(auth_user, title="家庭待办")

    # 重复传参 + 逗号分隔混用，空白项应被忽略。
    repeated = get_search(auth_client, {"q": "家庭", "types": ["todo", "sticky_note,,"]})
    assert repeated["todos"]["total"] == 1
    assert repeated["sticky_notes"]["total"] == 1
    assert repeated["events"]["total"] == 0
    assert repeated["notes"]["total"] == 0

    # 全部为空白时按「未限定类型」处理，四类都会搜索。
    blank = get_search(auth_client, {"q": "家庭", "types": ""})
    assert blank["todos"]["total"] == 1
    assert blank["sticky_notes"]["total"] == 1
    assert blank["events"]["total"] == 0
    assert blank["notes"]["total"] == 0


@pytest.mark.django_db
def test_search_uses_constant_query_count(
    auth_client: APIClient,
    auth_user: User,
    django_assert_num_queries: DjangoAssertNumQueries,
) -> None:
    tag = create_tag(auth_user)
    create_note(auth_user, title="家庭便签").tags.add(tag)
    create_todo(auth_user, title="家庭待办").tags.add(tag)
    create_event(auth_user, title="家庭日程").tags.add(tag)

    # 每类各一次计数、一次取数、一次标签预取；笔记无关联字段，只多两次查询，
    # 合计 11 次，与命中条数无关。
    with django_assert_num_queries(11):
        response = auth_client.get(reverse("search"), {"q": "家庭"})

    assert response.status_code == 200


@pytest.mark.django_db
def test_search_isolates_other_users_data(
    auth_client: APIClient,
    auth_user: User,  # noqa: ARG001 - 依赖夹具创建并认证当前用户
) -> None:
    stranger = create_other_user()
    create_note(stranger, title="他人家庭便签")
    create_todo(stranger, title="他人家庭待办")
    create_event(stranger, title="他人家庭日程")

    payload = get_search(auth_client, {"q": "家庭"})

    for group in ("sticky_notes", "todos", "events"):
        assert payload[group] == {"items": [], "total": 0}


@pytest.mark.django_db
def test_dashboard_mini_calendar_uses_aware_month_boundaries(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    # 月初零点前一刻的待办归属上月，不应出现在本月月历中。
    create_todo(auth_user, title="上月待办", due_at=datetime(2026, 2, 28, 23, tzinfo=UTC))

    payload = get_dashboard(auth_client, date="2026-03-15", timezone=UTC_TZ)

    assert all(item["has_due_todos"] is False for item in payload["mini_calendar"])
    assert all(item["has_completed_todos"] is False for item in payload["mini_calendar"])
