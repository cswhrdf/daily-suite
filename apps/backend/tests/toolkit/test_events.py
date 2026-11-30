"""日程接口测试：CRUD、跨用户隔离、时间校验、全天事件时刻原样保存、范围相交与过滤排序。"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta, timezone
from typing import TYPE_CHECKING

import allure
import pytest
from django.contrib.auth.models import User
from django.urls import reverse
from rest_framework.test import APIClient

from toolkit.models.event import (
    DEFAULT_EVENT_COLOR,
    EVENT_COLOR_CHOICES,
    EVENT_UNTITLED,
    Event,
)
from toolkit.models.tag import TAG_COLOR_CHOICES, Tag

if TYPE_CHECKING:
    from rest_framework.response import Response

pytestmark = [
    allure.epic("日程"),
    allure.feature("CRUD 与范围查询"),
    allure.label("layer", "integration"),
    allure.severity(allure.severity_level.NORMAL),
]

TAG_COLOR = TAG_COLOR_CHOICES[0]
SECOND_COLOR = EVENT_COLOR_CHOICES[1]
# 用户本地时区（东八区）：全天事件边界由客户端按此时区生成后提交。
LOCAL_TZ = timezone(timedelta(hours=8))

# 日程读接口的完整字段集合，用于断言响应契约不漂移。
EVENT_FIELDS = {
    "id",
    "title",
    "description",
    "location",
    "starts_at",
    "ends_at",
    "all_day",
    "color",
    "tags",
    "created_at",
    "updated_at",
}


def at_utc(day: int, hour: int = 9, minute: int = 0) -> datetime:
    """构造 2026 年 3 月的 UTC 时间，便于表达日历日边界。"""
    return datetime(2026, 3, day, hour, minute, tzinfo=UTC)


def create_event(  # noqa: PLR0913 - 测试预置数据，逐个字段可读性优先
    owner: User,
    *,
    title: str = "日程",
    starts_at: datetime | None = None,
    ends_at: datetime | None = None,
    all_day: bool = False,
    color: str = DEFAULT_EVENT_COLOR,
) -> Event:
    """直接经 ORM 建一条日程，供需要预置数据的用例复用。"""
    return Event.objects.create(
        owner=owner,
        title=title,
        starts_at=starts_at or at_utc(5),
        ends_at=ends_at or at_utc(5, 10),
        all_day=all_day,
        color=color,
    )


def create_tag(owner: User, name: str = "工作") -> Tag:
    """直接经 ORM 建一条标签。"""
    return Tag.objects.create(owner=owner, name=name, color=TAG_COLOR)


def create_other_user(username: str = "stranger") -> User:
    """创建另一名用户，用于验证跨用户隔离。"""
    return User.objects.create_user(username=username, password="pw")  # noqa: S106 - 测试专用口令


def titles_of(response: Response) -> list[str]:
    """从分页响应中提取标题列表，便于断言筛选结果。"""
    return [item["title"] for item in response.data["results"]]


@pytest.mark.django_db
def test_list_requires_authentication() -> None:
    response = APIClient().get(reverse("event-list"))

    assert response.status_code == 401


@pytest.mark.django_db
def test_create_returns_read_fields_and_owner(auth_client: APIClient, auth_user: User) -> None:
    response = auth_client.post(
        reverse("event-list"),
        {
            "title": "家庭聚餐",
            "description": "六点开饭",
            "location": "家里",
            "starts_at": at_utc(5, 18).isoformat(),
            "ends_at": at_utc(5, 20).isoformat(),
        },
        format="json",
    )

    assert response.status_code == 201
    payload = response.json()
    assert set(payload) == EVENT_FIELDS
    assert payload["title"] == "家庭聚餐"
    assert payload["location"] == "家里"
    assert payload["all_day"] is False
    assert payload["color"] == DEFAULT_EVENT_COLOR
    assert payload["tags"] == []
    assert Event.objects.get(pk=payload["id"]).owner == auth_user


@pytest.mark.django_db
def test_create_with_tags_returns_tag_summary(auth_client: APIClient, auth_user: User) -> None:
    tag = create_tag(auth_user)

    response = auth_client.post(
        reverse("event-list"),
        {
            "title": "带标签日程",
            "starts_at": at_utc(5).isoformat(),
            "ends_at": at_utc(5, 10).isoformat(),
            "tag_ids": [tag.pk],
        },
        format="json",
    )

    assert response.status_code == 201
    assert response.json()["tags"] == [{"id": tag.pk, "name": "工作", "color": TAG_COLOR}]
    assert Event.objects.get(pk=response.json()["id"]).tags.count() == 1


@pytest.mark.django_db
def test_create_with_other_users_tag_is_rejected(auth_client: APIClient) -> None:
    foreign_tag = create_tag(create_other_user())

    response = auth_client.post(
        reverse("event-list"),
        {
            "title": "标题",
            "starts_at": at_utc(5).isoformat(),
            "ends_at": at_utc(5, 10).isoformat(),
            "tag_ids": [foreign_tag.pk],
        },
        format="json",
    )

    assert response.status_code == 400
    assert response.json()["tag_ids"] == ["只能关联当前用户自己的标签。"]
    assert not Event.objects.exists()


@pytest.mark.django_db
def test_create_with_invalid_color_returns_400(auth_client: APIClient) -> None:
    response = auth_client.post(
        reverse("event-list"),
        {
            "title": "标题",
            "starts_at": at_utc(5).isoformat(),
            "ends_at": at_utc(5, 10).isoformat(),
            "color": "#000000",
        },
        format="json",
    )

    assert response.status_code == 400
    assert response.json()["color"] == ["颜色不在受控色板内，请选择允许的颜色值。"]
    assert not Event.objects.exists()


@pytest.mark.django_db
@pytest.mark.parametrize("ends_at", [at_utc(5, 8), at_utc(5)])
def test_create_with_ends_not_after_starts_returns_400(
    auth_client: APIClient,
    ends_at: datetime,
) -> None:
    """结束早于或等于开始都拒绝，错误定位到 ``ends_at``。"""
    response = auth_client.post(
        reverse("event-list"),
        {
            "title": "标题",
            "starts_at": at_utc(5, 9).isoformat(),
            "ends_at": ends_at.isoformat(),
        },
        format="json",
    )

    assert response.status_code == 400
    assert response.json()["ends_at"] == ["结束时间必须晚于开始时间。"]
    assert not Event.objects.exists()


@pytest.mark.django_db
def test_create_without_times_returns_chinese_errors(auth_client: APIClient) -> None:
    missing_start = auth_client.post(reverse("event-list"), {"title": "标题"}, format="json")
    missing_end = auth_client.post(
        reverse("event-list"),
        {"title": "标题", "starts_at": at_utc(5).isoformat()},
        format="json",
    )

    assert missing_start.status_code == 400
    assert missing_start.json()["starts_at"] == ["请填写开始时间。"]
    assert missing_end.status_code == 400
    assert missing_end.json()["ends_at"] == ["请填写结束时间。"]


@pytest.mark.django_db
def test_create_with_invalid_time_format_returns_chinese_error(auth_client: APIClient) -> None:
    response = auth_client.post(
        reverse("event-list"),
        {"title": "标题", "starts_at": "不是时间", "ends_at": at_utc(5).isoformat()},
        format="json",
    )

    assert response.status_code == 400
    assert response.json()["starts_at"] == ["开始时间格式不正确，请使用 ISO 8601 格式。"]


@pytest.mark.django_db
def test_create_all_day_saves_times_as_sent(
    auth_client: APIClient,
) -> None:
    """全天事件按客户端本地时区的日历日边界提交，后端原样保存时刻，不做规整。"""
    starts_at = datetime(2026, 3, 5, 0, 0, tzinfo=LOCAL_TZ)
    ends_at = datetime(2026, 3, 6, 0, 0, tzinfo=LOCAL_TZ)

    response = auth_client.post(
        reverse("event-list"),
        {
            "title": "全天会议",
            "all_day": True,
            "starts_at": starts_at.isoformat(),
            "ends_at": ends_at.isoformat(),
        },
        format="json",
    )

    assert response.status_code == 201
    payload = response.json()
    # 存储与读回都是同一时刻：带偏移的提交值被换成 UTC 表示，但瞬时值不变。
    assert datetime.fromisoformat(payload["starts_at"]) == starts_at
    assert datetime.fromisoformat(payload["ends_at"]) == ends_at
    stored = Event.objects.get(pk=payload["id"])
    assert stored.all_day is True
    assert stored.starts_at == starts_at
    assert stored.ends_at == ends_at


@pytest.mark.django_db
def test_create_all_day_keeps_multi_day_range_as_sent(
    auth_client: APIClient,
) -> None:
    """跨多天的全天事件保持提交的起止时刻，不做日历日边界规整。"""
    starts_at = datetime(2026, 3, 5, 0, 0, tzinfo=LOCAL_TZ)
    ends_at = datetime(2026, 3, 7, 0, 0, tzinfo=LOCAL_TZ)

    response = auth_client.post(
        reverse("event-list"),
        {
            "title": "两天活动",
            "all_day": True,
            "starts_at": starts_at.isoformat(),
            "ends_at": ends_at.isoformat(),
        },
        format="json",
    )

    assert response.status_code == 201
    payload = response.json()
    assert datetime.fromisoformat(payload["starts_at"]) == starts_at
    assert datetime.fromisoformat(payload["ends_at"]) == ends_at
    stored = Event.objects.get(pk=payload["id"])
    assert stored.starts_at == starts_at
    assert stored.ends_at == ends_at


@pytest.mark.django_db
def test_times_serialize_as_iso_8601_with_offset(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    event = create_event(auth_user, title="普通日程", starts_at=at_utc(5, 9), ends_at=at_utc(5, 10))

    response = auth_client.get(reverse("event-detail", args=[event.pk]))

    assert response.status_code == 200
    payload = response.json()
    assert payload["starts_at"] == "2026-03-05T09:00:00+00:00"
    assert payload["ends_at"] == "2026-03-05T10:00:00+00:00"


@pytest.mark.django_db
def test_list_range_hits_cross_day_event(auth_client: APIClient, auth_user: User) -> None:
    crossing = create_event(
        auth_user,
        title="跨日",
        starts_at=at_utc(5, 23),
        ends_at=at_utc(6, 1),
    )
    create_event(auth_user, title="次日", starts_at=at_utc(6, 9), ends_at=at_utc(6, 10))

    response = auth_client.get(
        reverse("event-list"),
        {"start": at_utc(5).isoformat(), "end": at_utc(6).isoformat()},
    )

    assert titles_of(response) == [crossing.title]


@pytest.mark.django_db
def test_list_range_boundaries_are_half_open(auth_client: APIClient, auth_user: User) -> None:
    """事件结束等于区间起点、事件开始等于区间终点都不算相交。"""
    create_event(auth_user, title="结束于起点", starts_at=at_utc(4, 22), ends_at=at_utc(5))
    create_event(auth_user, title="始于终点", starts_at=at_utc(6), ends_at=at_utc(6, 1))
    inside = create_event(auth_user, title="区间内", starts_at=at_utc(5, 9), ends_at=at_utc(5, 10))

    response = auth_client.get(
        reverse("event-list"),
        {"start": at_utc(5).isoformat(), "end": at_utc(6).isoformat()},
    )

    assert titles_of(response) == [inside.title]


@pytest.mark.django_db
def test_list_range_with_single_bound_and_without_bounds(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    early = create_event(auth_user, title="更早", starts_at=at_utc(4, 9), ends_at=at_utc(4, 10))
    late = create_event(auth_user, title="更晚", starts_at=at_utc(7, 9), ends_at=at_utc(7, 10))

    only_start = auth_client.get(reverse("event-list"), {"start": at_utc(5).isoformat()})
    only_end = auth_client.get(reverse("event-list"), {"end": at_utc(5).isoformat()})
    no_bounds = auth_client.get(reverse("event-list"))

    # 单边缺失时另一侧不设限；双边缺失时返回全部（仍走分页）。
    assert titles_of(only_start) == [late.title]
    assert titles_of(only_end) == [early.title]
    assert titles_of(no_bounds) == [early.title, late.title]


@pytest.mark.django_db
def test_list_filter_by_tag(auth_client: APIClient, auth_user: User) -> None:
    tag = create_tag(auth_user)
    tagged = create_event(auth_user, title="有标签")
    tagged.tags.add(tag)
    create_event(auth_user, title="无标签", starts_at=at_utc(6), ends_at=at_utc(6, 1))

    response = auth_client.get(reverse("event-list"), {"tag": tag.pk})

    assert titles_of(response) == [tagged.title]


@pytest.mark.django_db
def test_list_search_matches_title_and_description(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    create_event(auth_user, title="家庭聚餐")
    described = create_event(auth_user, title="读书会", starts_at=at_utc(6), ends_at=at_utc(6, 1))
    described.description = "讨论家庭主题"
    described.save()
    create_event(auth_user, title="无关", starts_at=at_utc(7), ends_at=at_utc(7, 1))

    response = auth_client.get(reverse("event-list"), {"search": "家庭"})

    assert titles_of(response) == ["家庭聚餐", "读书会"]


@pytest.mark.django_db
def test_list_default_ordering_and_explicit_desc(auth_client: APIClient, auth_user: User) -> None:
    create_event(auth_user, title="晚", starts_at=at_utc(6), ends_at=at_utc(6, 1))
    create_event(auth_user, title="早", starts_at=at_utc(5), ends_at=at_utc(5, 1))

    default = auth_client.get(reverse("event-list"))
    descending = auth_client.get(reverse("event-list"), {"ordering": "-starts_at"})

    assert titles_of(default) == ["早", "晚"]
    assert titles_of(descending) == ["晚", "早"]


@pytest.mark.django_db
def test_retrieve_own_event(auth_client: APIClient, auth_user: User) -> None:
    event = create_event(auth_user, title="标题")

    response = auth_client.get(reverse("event-detail", args=[event.pk]))

    assert response.status_code == 200
    assert set(response.json()) == EVENT_FIELDS


@pytest.mark.django_db
def test_retrieve_other_users_event_returns_404(auth_client: APIClient) -> None:
    foreign = create_event(create_other_user(), title="他人")

    response = auth_client.get(reverse("event-detail", args=[foreign.pk]))

    assert response.status_code == 404


@pytest.mark.django_db
def test_update_event_fields(auth_client: APIClient, auth_user: User) -> None:
    event = create_event(auth_user, title="原标题")

    response = auth_client.patch(
        reverse("event-detail", args=[event.pk]),
        {"title": "新标题", "location": "会议室", "color": SECOND_COLOR},
        format="json",
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["title"] == "新标题"
    assert payload["location"] == "会议室"
    assert payload["color"] == SECOND_COLOR
    assert Event.objects.get(pk=event.pk).title == "新标题"


@pytest.mark.django_db
def test_patch_to_all_day_keeps_existing_times(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    """PATCH 仅把 ``all_day`` 置真时不改变已有起止时间。"""
    event = create_event(auth_user, starts_at=at_utc(5, 9), ends_at=at_utc(5, 10))

    response = auth_client.patch(
        reverse("event-detail", args=[event.pk]),
        {"all_day": True},
        format="json",
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["all_day"] is True
    assert payload["starts_at"] == "2026-03-05T09:00:00+00:00"
    assert payload["ends_at"] == "2026-03-05T10:00:00+00:00"
    stored = Event.objects.get(pk=event.pk)
    assert stored.starts_at == at_utc(5, 9)
    assert stored.ends_at == at_utc(5, 10)


@pytest.mark.django_db
def test_update_with_ends_before_starts_returns_400(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    event = create_event(auth_user, starts_at=at_utc(5, 9), ends_at=at_utc(5, 10))

    response = auth_client.patch(
        reverse("event-detail", args=[event.pk]),
        {"ends_at": at_utc(5, 8).isoformat()},
        format="json",
    )

    assert response.status_code == 400
    assert response.json()["ends_at"] == ["结束时间必须晚于开始时间。"]
    assert Event.objects.get(pk=event.pk).ends_at == at_utc(5, 10)


@pytest.mark.django_db
def test_update_other_users_event_returns_404(auth_client: APIClient) -> None:
    foreign = create_event(create_other_user(), title="他人")

    response = auth_client.patch(
        reverse("event-detail", args=[foreign.pk]),
        {"title": "篡改"},
        format="json",
    )

    assert response.status_code == 404
    assert Event.objects.get(pk=foreign.pk).title == "他人"


@pytest.mark.django_db
def test_delete_event_returns_204(auth_client: APIClient, auth_user: User) -> None:
    event = create_event(auth_user, title="待删除")

    response = auth_client.delete(reverse("event-detail", args=[event.pk]))

    assert response.status_code == 204
    assert not Event.objects.filter(pk=event.pk).exists()


@pytest.mark.django_db
def test_delete_other_users_event_returns_404(auth_client: APIClient) -> None:
    foreign = create_event(create_other_user(), title="他人")

    response = auth_client.delete(reverse("event-detail", args=[foreign.pk]))

    assert response.status_code == 404
    assert Event.objects.filter(pk=foreign.pk).exists()


@pytest.mark.django_db
def test_list_returns_only_own_events(auth_client: APIClient, auth_user: User) -> None:
    own = create_event(auth_user, title="自己的")
    create_event(create_other_user(), title="他人的")

    response = auth_client.get(reverse("event-list"))

    assert titles_of(response) == [own.title]


@pytest.mark.django_db
def test_str_falls_back_when_title_is_empty(auth_user: User) -> None:
    event = create_event(auth_user, title="")

    assert str(event) == EVENT_UNTITLED
