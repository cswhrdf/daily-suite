"""全端点越权矩阵测试：水平越权（IDOR）与跨用户数据隔离的系统化覆盖。

本文件把「甲方创建资源、乙方尝试访问」的越权面集中成参数化矩阵：
详情读写删、三个自定义动作、关联字段归属校验、列表与聚合视图隔离、匿名访问。
项目约定越权访问他人资源返回 404（``get_queryset`` 按 owner 过滤导致取不到对象），
关联字段（``tag_ids`` / ``parent_id``）由序列化器按归属校验，返回 400。
"""

from __future__ import annotations

from datetime import UTC, datetime

import allure
import pytest
from django.contrib.auth.models import User
from django.urls import reverse
from rest_framework.test import APIClient

from stickynotes.models.sticky_note import StickyNote
from tags.models.tag import TAG_COLOR_CHOICES, Tag
from toolkit.models.event import Event
from toolkit.models.todo import TODO_STATUS_PENDING, Todo

pytestmark = [
    allure.epic("越权矩阵"),
    allure.feature("水平越权与跨用户隔离"),
    allure.label("layer", "integration"),
    allure.severity(allure.severity_level.CRITICAL),
]

TAG_COLOR = TAG_COLOR_CHOICES[1]
EVENT_START = datetime(2026, 3, 15, 9, tzinfo=UTC)
EVENT_END = datetime(2026, 3, 15, 10, tzinfo=UTC)

# 资源类型到详情路由名的映射：矩阵的行维度。
DETAIL_URL_NAMES: dict[str, str] = {
    "tag": "tag-detail",
    "stickynote": "stickynote-detail",
    "todo": "todo-detail",
    "event": "event-detail",
}

# 预置资源时使用的标题/名称：越权写入被拒绝后，用它断言数据未被改动。
CREATED_LABELS: dict[str, str] = {
    "tag": "甲方标签",
    "stickynote": "甲方便签",
    "todo": "甲方待办",
    "event": "甲方日程",
}

# PUT/PATCH 所需的合法弹体：即使实际在取对象阶段就 404，也保证用例本身可读且合法。
UPDATE_PAYLOADS: dict[str, dict[str, object]] = {
    "tag": {"name": "篡改名称", "color": TAG_COLOR_CHOICES[0]},
    "stickynote": {"title": "篡改标题", "content": "篡改内容"},
    "todo": {"title": "篡改标题", "description": "篡改内容"},
    "event": {
        "title": "篡改标题",
        "starts_at": EVENT_START.isoformat(),
        "ends_at": EVENT_END.isoformat(),
    },
}

TAG_FOREIGN_ERROR = "只能关联当前用户自己的标签。"
PARENT_FOREIGN_ERROR = "只能关联当前用户自己的待办。"
REORDER_FOREIGN_ERROR = "ordered_ids 中存在不属于当前用户的便签 ID。"


def create_tag_record(owner: User, name: str = "甲方标签") -> Tag:
    """直接经 ORM 建一条标签。"""
    return Tag.objects.create(owner=owner, name=name, color=TAG_COLOR)


def create_note_record(owner: User, title: str = "甲方便签") -> StickyNote:
    """直接经 ORM 建一条便签；``position`` 由服务端维护，此处显式给固定值。"""
    return StickyNote.objects.create(owner=owner, title=title, position=0)


def create_todo_record(
    owner: User,
    title: str = "甲方待办",
    due_at: datetime | None = None,
) -> Todo:
    """直接经 ORM 建一条待办；``position`` 由服务端维护，此处显式给固定值。"""
    return Todo.objects.create(owner=owner, title=title, position=0, due_at=due_at)


def create_event_record(owner: User, title: str = "甲方日程") -> Event:
    """直接经 ORM 建一条日程，起止时间固定且满足先后顺序。"""
    return Event.objects.create(
        owner=owner,
        title=title,
        starts_at=EVENT_START,
        ends_at=EVENT_END,
    )


def create_owned_resource(resource: str, owner: User) -> Tag | StickyNote | Todo | Event:
    """按资源类型预置一条归属 ``owner`` 的记录。"""
    match resource:
        case "tag":
            return create_tag_record(owner)
        case "stickynote":
            return create_note_record(owner)
        case "todo":
            return create_todo_record(owner)
        case "event":
            return create_event_record(owner)
    raise AssertionError


def create_tag_bearing_resource(resource: str, owner: User) -> StickyNote | Todo | Event:
    """按资源类型预置一条支持关联标签的记录。"""
    match resource:
        case "stickynote":
            return create_note_record(owner)
        case "todo":
            return create_todo_record(owner)
        case "event":
            return create_event_record(owner)
    raise AssertionError


def resource_label(resource: str, pk: int) -> str:
    """读取资源当前的可辨识文本，用于断言越权写入没有落库。"""
    match resource:
        case "tag":
            return Tag.objects.get(pk=pk).name
        case "stickynote":
            return StickyNote.objects.get(pk=pk).title
        case "todo":
            return Todo.objects.get(pk=pk).title
        case "event":
            return Event.objects.get(pk=pk).title
    raise AssertionError


def resource_count(resource: str) -> int:
    """返回某类资源在当前用户范围内的总条数，用于断言非法创建未落库。"""
    match resource:
        case "stickynote":
            return StickyNote.objects.count()
        case "todo":
            return Todo.objects.count()
        case "event":
            return Event.objects.count()
    raise AssertionError


def tag_association_payload(resource: str, tag_id: int) -> dict[str, object]:
    """构造「创建时引用他人标签」的弹体，补齐各资源的最小必填字段。"""
    payload: dict[str, object] = {"tag_ids": [tag_id]}
    match resource:
        case "stickynote":
            payload["title"] = "新建便签"
        case "todo":
            payload["title"] = "新建待办"
        case "event":
            payload["title"] = "新建日程"
            payload["starts_at"] = EVENT_START.isoformat()
            payload["ends_at"] = EVENT_END.isoformat()
    return payload


@pytest.fixture
def owner(db: None) -> User:  # noqa: ARG001 - 依赖 db 夹具开启数据库访问
    """创建资源归属用户（甲方）。"""
    return User.objects.create_user(username="matrix-owner", password="pw")  # noqa: S106 - 测试专用口令


@pytest.fixture
def other(db: None) -> User:  # noqa: ARG001 - 依赖 db 夹具开启数据库访问
    """创建另一名用户（乙方），用于发起越权访问。"""
    return User.objects.create_user(username="matrix-other", password="pw")  # noqa: S106 - 测试专用口令


@pytest.fixture
def owner_client(owner: User) -> APIClient:
    """返回以甲方身份认证的客户端。"""
    client = APIClient()
    client.force_authenticate(user=owner)
    return client


@pytest.fixture
def other_client(other: User) -> APIClient:
    """返回以乙方身份认证的客户端。"""
    client = APIClient()
    client.force_authenticate(user=other)
    return client


# ---------- 一、详情越权：他人资源对 GET/PUT/PATCH/DELETE 一律 404 ----------


@pytest.mark.django_db
@pytest.mark.parametrize("resource", list(DETAIL_URL_NAMES))
@pytest.mark.parametrize("http_method", ["get", "put", "patch", "delete"])
def test_other_user_cannot_touch_owned_resource_detail(
    owner: User,
    other_client: APIClient,
    resource: str,
    http_method: str,
) -> None:
    """乙方对甲方详情依次执行四种方法都返回 404，且记录内容保持不变。"""
    target = create_owned_resource(resource, owner)
    url = reverse(DETAIL_URL_NAMES[resource], args=[target.pk])

    match http_method:
        case "get":
            response = other_client.get(url)
        case "put":
            response = other_client.put(url, UPDATE_PAYLOADS[resource], format="json")
        case "patch":
            response = other_client.patch(url, UPDATE_PAYLOADS[resource], format="json")
        case "delete":
            response = other_client.delete(url)
        case _:
            raise AssertionError

    assert response.status_code == 404
    assert resource_label(resource, target.pk) == CREATED_LABELS[resource]


# ---------- 二、自定义动作越权 ----------


@pytest.mark.django_db
def test_other_user_cannot_convert_owned_note_to_todo(
    owner: User,
    other_client: APIClient,
) -> None:
    """乙方对甲方便签执行转待办返回 404，且不产生任何待办。"""
    note = create_note_record(owner)

    response = other_client.post(
        reverse("stickynote-convert-to-todo", args=[note.pk]),
        {},
        format="json",
    )

    assert response.status_code == 404
    assert not Todo.objects.exists()


@pytest.mark.django_db
def test_other_user_cannot_move_owned_todo(
    owner: User,
    other_client: APIClient,
) -> None:
    """乙方对甲方待办执行移动返回 404，且待办状态保持不变。"""
    todo = create_todo_record(owner)

    response = other_client.post(
        reverse("todo-move", args=[todo.pk]),
        {"status": "done", "ordered_ids": [todo.pk]},
        format="json",
    )

    assert response.status_code == 404
    assert Todo.objects.get(pk=todo.pk).status == TODO_STATUS_PENDING


@pytest.mark.django_db
def test_reorder_with_owned_note_id_is_rejected(
    owner: User,
    other: User,
    other_client: APIClient,
) -> None:
    """乙方把自己的便签主键换成甲方便签时，重排校验按归属拒绝，双方位置不变。

    校验顺序为先比数量再比集合，故乙方先拥有一条便签，使主键数量一致，
    才能命中「存在不属于当前用户的便签 ID」这条归属错误。
    """
    note = create_note_record(owner)
    own_note = create_note_record(other, title="乙方便签")

    response = other_client.post(
        reverse("stickynote-reorder"),
        {"ordered_ids": [note.pk]},
        format="json",
    )

    assert response.status_code == 400
    assert response.json() == [REORDER_FOREIGN_ERROR]
    assert StickyNote.objects.get(pk=note.pk).position == 0
    assert StickyNote.objects.get(pk=own_note.pk).position == 0


# ---------- 三、关联字段越权：引用他人标签 / 父任务返回 400 ----------


@pytest.mark.django_db
@pytest.mark.parametrize("resource", ["stickynote", "todo", "event"])
@pytest.mark.parametrize("mode", ["create", "update"])
def test_associating_other_users_tag_is_rejected(
    owner: User,
    other: User,
    owner_client: APIClient,
    resource: str,
    mode: str,
) -> None:
    """甲方创建或更新自己资源时引用乙方标签都返回 400，且资源未被写入。"""
    foreign_tag = create_tag_record(other, name="乙方标签")

    if mode == "create":
        response = owner_client.post(
            reverse(f"{resource}-list"),
            tag_association_payload(resource, foreign_tag.pk),
            format="json",
        )

        assert response.status_code == 400
        assert response.json()["tag_ids"] == [TAG_FOREIGN_ERROR]
        assert resource_count(resource) == 0
        return

    target = create_tag_bearing_resource(resource, owner)
    response = owner_client.patch(
        reverse(f"{resource}-detail", args=[target.pk]),
        {"tag_ids": [foreign_tag.pk]},
        format="json",
    )

    assert response.status_code == 400
    assert response.json()["tag_ids"] == [TAG_FOREIGN_ERROR]
    assert target.tags.count() == 0


@pytest.mark.django_db
@pytest.mark.parametrize("mode", ["create", "update"])
def test_associating_other_users_parent_todo_is_rejected(
    owner: User,
    other: User,
    owner_client: APIClient,
    mode: str,
) -> None:
    """甲方创建或更新待办时把乙方待办设为父任务都返回 400。"""
    foreign_parent = create_todo_record(other, title="乙方父任务")

    if mode == "create":
        response = owner_client.post(
            reverse("todo-list"),
            {"title": "新建待办", "parent_id": foreign_parent.pk},
            format="json",
        )

        assert response.status_code == 400
        assert response.json()["parent_id"] == [PARENT_FOREIGN_ERROR]
        assert Todo.objects.filter(owner=owner).count() == 0
        return

    target = create_todo_record(owner)
    response = owner_client.patch(
        reverse("todo-detail", args=[target.pk]),
        {"parent_id": foreign_parent.pk},
        format="json",
    )

    assert response.status_code == 400
    assert response.json()["parent_id"] == [PARENT_FOREIGN_ERROR]
    assert Todo.objects.get(pk=target.pk).parent is None


# ---------- 四、列表与聚合视图隔离 ----------


@pytest.mark.django_db
@pytest.mark.parametrize("resource", list(DETAIL_URL_NAMES))
def test_list_excludes_other_users_resources(
    owner: User,
    other_client: APIClient,
    resource: str,
) -> None:
    """乙方访问四类列表均返回 200，且结果中不含甲方资源主键。"""
    created = create_owned_resource(resource, owner)

    response = other_client.get(reverse(f"{resource}-list"))

    assert response.status_code == 200
    assert created.pk not in [item["id"] for item in response.json()["results"]]


@pytest.mark.django_db
def test_dashboard_excludes_other_users_aggregates(
    owner: User,
    other_client: APIClient,
) -> None:
    """乙方访问首页聚合时，待办、日程与最近便签三块都不出现甲方数据。"""
    create_todo_record(owner, title="甲方今日待办", due_at=EVENT_START)
    create_event_record(owner, title="甲方今日日程")
    create_note_record(owner, title="甲方便签")

    response = other_client.get(
        reverse("dashboard"),
        {"date": "2026-03-15", "timezone": "UTC"},
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["today_todos"] == []
    assert payload["today_events"] == []
    assert payload["recent_sticky_notes"] == []


@pytest.mark.django_db
def test_search_excludes_other_users_matching_resources(
    owner: User,
    other_client: APIClient,
) -> None:
    """乙方按同一关键字搜索时，三个分组都不返回甲方的匹配资源。"""
    create_note_record(owner, title="隔离关键字便签")
    create_todo_record(owner, title="隔离关键字待办")
    create_event_record(owner, title="隔离关键字日程")

    response = other_client.get(reverse("search"), {"q": "隔离关键字"})

    assert response.status_code == 200
    payload = response.json()
    for group in ("sticky_notes", "todos", "events"):
        assert payload[group] == {"items": [], "total": 0}


@pytest.mark.django_db
@pytest.mark.parametrize(
    ("url_name", "query"),
    [
        ("tag-list", {}),
        ("stickynote-list", {}),
        ("todo-list", {}),
        ("event-list", {}),
        ("dashboard", {}),
        ("search", {"q": "家庭"}),
    ],
)
def test_anonymous_access_returns_401(url_name: str, query: dict[str, str]) -> None:
    """匿名访问列表、聚合与搜索端点一律返回 401。"""
    response = APIClient().get(reverse(url_name), query)

    assert response.status_code == 401
