"""待办接口测试：CRUD、跨用户隔离、子任务约束、过滤排序、移动与级联删除策略。"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, cast

import allure
import pytest
from django.contrib.auth.models import User
from django.urls import reverse
from django.utils import timezone
from freezegun import freeze_time
from rest_framework import serializers
from rest_framework.test import APIClient, APIRequestFactory

from stickynotes.models.sticky_note import StickyNote
from tags.models.tag import TAG_COLOR_CHOICES, Tag
from toolkit.models.todo import (
    TODO_PRIORITY_CHOICES,
    TODO_STATUS_CHOICES,
    TODO_STATUS_DONE,
    TODO_STATUS_PENDING,
    Todo,
)
from toolkit.serializers import TodoSerializer
from toolkit.views import TodoViewSet

if TYPE_CHECKING:
    from rest_framework.serializers import BaseSerializer

pytestmark = [
    allure.epic("待办"),
    allure.feature("CRUD 与子任务"),
    allure.label("layer", "integration"),
    allure.severity(allure.severity_level.NORMAL),
]

TAG_COLOR = TAG_COLOR_CHOICES[0]
IN_PROGRESS = TODO_STATUS_CHOICES[1][0]
HIGH_PRIORITY = TODO_PRIORITY_CHOICES[2][0]

# 待办读接口的完整字段集合，用于断言响应契约不漂移。
TODO_FIELDS = {
    "id",
    "title",
    "description",
    "status",
    "priority",
    "due_at",
    "starts_at",
    "rrule",
    "position",
    "parent_id",
    "source_sticky_note_id",
    "completed_at",
    "tags",
    "created_at",
    "updated_at",
}

DEFAULT_TAG_NAME = "工作"

# 每日重复：完成一次后时间段整体后移一天。
DAILY_RULE = "FREQ=DAILY"


def create_todo(  # noqa: PLR0913 - 测试预置数据，逐个字段可读性优先
    owner: User,
    *,
    title: str = "待办",
    status: str = TODO_STATUS_PENDING,
    position: int = 0,
    priority: str = TODO_PRIORITY_CHOICES[1][0],
    due_at: datetime | None = None,
    starts_at: datetime | None = None,
    rrule: str = "",
    parent: Todo | None = None,
) -> Todo:
    """直接经 ORM 建一条待办，供需要预置数据的用例复用。"""
    return Todo.objects.create(
        owner=owner,
        title=title,
        status=status,
        position=position,
        priority=priority,
        due_at=due_at,
        starts_at=starts_at,
        rrule=rrule,
        parent=parent,
    )


def at_utc(day: int, hour: int = 9, month: int = 3) -> datetime:
    """构造 2026 年（默认 3 月）的 UTC 时间，便于断言重复任务的时间段。"""
    return datetime(2026, month, day, hour, tzinfo=UTC)


def create_tag(owner: User, name: str = DEFAULT_TAG_NAME) -> Tag:
    """直接经 ORM 建一条标签。"""
    return Tag.objects.create(owner=owner, name=name, color=TAG_COLOR)


def create_other_user(username: str = "stranger") -> User:
    """创建另一名用户，用于验证跨用户隔离。"""
    return User.objects.create_user(username=username, password="pw")  # noqa: S106 - 测试专用口令


def snapshot(todos: list[Todo]) -> dict[int, tuple[int, str]]:
    """返回给定待办在数据库中的位置与状态快照，便于断言「未落库」。"""
    return {
        todo.pk: (todo.position, todo.status)
        for todo in Todo.objects.filter(pk__in=[todo.pk for todo in todos])
    }


@pytest.mark.django_db
def test_list_requires_authentication() -> None:
    response = APIClient().get(reverse("todo-list"))

    assert response.status_code == 401


@pytest.mark.django_db
def test_create_appends_position_and_ignores_read_only_fields(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    response = auth_client.post(
        reverse("todo-list"),
        {
            "title": "写周报",
            "status": TODO_STATUS_PENDING,
            "position": 99,
            "completed_at": timezone.now().isoformat(),
            "source_sticky_note_id": None,
        },
        format="json",
    )

    assert response.status_code == 201
    payload = response.json()
    assert set(payload) == TODO_FIELDS
    assert payload["status"] == TODO_STATUS_PENDING
    assert payload["priority"] == TODO_PRIORITY_CHOICES[1][0]
    assert payload["position"] == 0
    assert payload["completed_at"] is None
    assert payload["parent_id"] is None
    assert payload["source_sticky_note_id"] is None
    assert payload["starts_at"] is None
    # 未传重复规则即单次任务，``rrule`` 回读为空串而不是 null。
    assert payload["rrule"] == ""
    assert payload["tags"] == []
    assert Todo.objects.get(pk=payload["id"]).owner == auth_user


@pytest.mark.django_db
def test_position_is_appended_within_status_group(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    create_todo(auth_user, title="待办一", position=0)
    create_todo(auth_user, title="待办二", position=1)
    create_todo(auth_user, title="进行中", status=IN_PROGRESS, position=0)

    pending = auth_client.post(reverse("todo-list"), {"title": "待办三"}, format="json")
    progress = auth_client.post(
        reverse("todo-list"),
        {"title": "进行中二", "status": IN_PROGRESS},
        format="json",
    )
    done = auth_client.post(
        reverse("todo-list"),
        {"title": "已完成", "status": TODO_STATUS_DONE},
        format="json",
    )

    assert pending.json()["position"] == 2
    assert progress.json()["position"] == 1
    assert done.json()["position"] == 0
    assert done.json()["completed_at"] is not None


@pytest.mark.django_db
def test_position_is_appended_within_parent_group(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    parent_a = create_todo(auth_user, title="父任务甲", position=0)
    parent_b = create_todo(auth_user, title="父任务乙", position=1)
    child_a = create_todo(auth_user, title="甲的子任务", position=0, parent=parent_a)
    child_b = create_todo(auth_user, title="乙的子任务", position=0, parent=parent_b)

    under_a = auth_client.post(
        reverse("todo-list"),
        {"title": "甲的第二个子任务", "parent_id": parent_a.pk},
        format="json",
    )
    top_level = auth_client.post(reverse("todo-list"), {"title": "新的顶级任务"}, format="json")

    # 子任务只在同一父任务内递增，另一个父任务下的子任务不参与；
    # 顶级任务也不参与子任务分组，反之亦然。
    assert under_a.json()["position"] == 1
    assert top_level.json()["position"] == 2
    assert Todo.objects.get(pk=child_a.pk).position == 0
    assert Todo.objects.get(pk=child_b.pk).position == 0


@pytest.mark.django_db
def test_create_with_tags_and_parent_returns_read_fields(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    tag = create_tag(auth_user)
    parent = create_todo(auth_user, title="父任务")

    response = auth_client.post(
        reverse("todo-list"),
        {"title": "子任务", "tag_ids": [tag.pk], "parent_id": parent.pk},
        format="json",
    )

    assert response.status_code == 201
    payload = response.json()
    assert payload["tags"] == [{"id": tag.pk, "name": DEFAULT_TAG_NAME, "color": TAG_COLOR}]
    assert payload["parent_id"] == parent.pk
    child = Todo.objects.get(pk=payload["id"])
    assert child.parent == parent
    assert child.tags.count() == 1


@pytest.mark.django_db
def test_create_with_invalid_status_and_priority_returns_400(auth_client: APIClient) -> None:
    bad_status = auth_client.post(
        reverse("todo-list"),
        {"title": "标题", "status": "blocked"},
        format="json",
    )
    bad_priority = auth_client.post(
        reverse("todo-list"),
        {"title": "标题", "priority": "urgent"},
        format="json",
    )

    assert bad_status.status_code == 400
    assert bad_status.json()["status"] == ["状态不在允许范围内。"]
    assert bad_priority.status_code == 400
    assert bad_priority.json()["priority"] == ["优先级不在允许范围内。"]
    assert not Todo.objects.exists()


@pytest.mark.django_db
def test_create_with_other_users_tag_is_rejected(auth_client: APIClient) -> None:
    foreign_tag = create_tag(create_other_user())

    response = auth_client.post(
        reverse("todo-list"),
        {"title": "标题", "tag_ids": [foreign_tag.pk]},
        format="json",
    )

    assert response.status_code == 400
    assert response.json()["tag_ids"] == ["只能关联当前用户自己的标签。"]
    assert not Todo.objects.exists()


@pytest.mark.django_db
def test_create_with_other_users_parent_is_rejected(auth_client: APIClient) -> None:
    foreign_parent = create_todo(create_other_user(), title="他人的父任务")

    response = auth_client.post(
        reverse("todo-list"),
        {"title": "标题", "parent_id": foreign_parent.pk},
        format="json",
    )

    assert response.status_code == 400
    assert response.json()["parent_id"] == ["只能关联当前用户自己的待办。"]
    # 只有他人的父任务留在库里，当前用户没有被写入任何待办。
    assert Todo.objects.count() == 1


@pytest.mark.django_db
def test_create_with_unknown_parent_returns_400(auth_client: APIClient) -> None:
    response = auth_client.post(
        reverse("todo-list"),
        {"title": "标题", "parent_id": 999_999},
        format="json",
    )

    assert response.status_code == 400
    assert response.json()["parent_id"] == ["父任务不存在。"]
    assert not Todo.objects.exists()


@pytest.mark.django_db
def test_create_under_a_subtask_is_rejected(auth_client: APIClient, auth_user: User) -> None:
    parent = create_todo(auth_user, title="父任务")
    child = create_todo(auth_user, title="子任务", parent=parent)

    response = auth_client.post(
        reverse("todo-list"),
        {"title": "孙任务", "parent_id": child.pk},
        format="json",
    )

    assert response.status_code == 400
    assert response.json()["parent_id"] == ["父任务本身不能再有父任务，仅支持一层子任务。"]
    assert Todo.objects.count() == 2


@pytest.mark.django_db
def test_list_returns_only_own_todos_in_default_order(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    create_todo(auth_user, title="待处理", position=0)
    create_todo(auth_user, title="已完成", status=TODO_STATUS_DONE, position=1)
    create_todo(auth_user, title="进行中", status=IN_PROGRESS, position=0)
    create_todo(create_other_user(), title="他人", position=0)

    response = auth_client.get(reverse("todo-list"))

    assert response.status_code == 200
    body = response.json()
    assert body["count"] == 3
    # 默认按 status、position 排序：done < in_progress < pending。
    assert [item["title"] for item in body["results"]] == ["已完成", "进行中", "待处理"]


@pytest.mark.django_db
def test_list_ordering_by_due_at(auth_client: APIClient, auth_user: User) -> None:
    now = timezone.now()
    create_todo(auth_user, title="晚", due_at=now + timedelta(days=2))
    create_todo(auth_user, title="早", due_at=now + timedelta(days=1))

    response = auth_client.get(reverse("todo-list"), {"ordering": "due_at"})

    assert [item["title"] for item in response.json()["results"]] == ["早", "晚"]


@pytest.mark.django_db
def test_list_filter_by_tag_status_and_priority(auth_client: APIClient, auth_user: User) -> None:
    tag = create_tag(auth_user)
    tagged = create_todo(auth_user, title="有标签", status=IN_PROGRESS, priority=HIGH_PRIORITY)
    tagged.tags.add(tag)
    create_todo(auth_user, title="无标签", position=1)

    tagged_ids = [
        item["id"]
        for item in auth_client.get(reverse("todo-list"), {"tag": tag.pk}).json()["results"]
    ]
    progress_ids = [
        item["id"]
        for item in auth_client.get(reverse("todo-list"), {"status": IN_PROGRESS}).json()["results"]
    ]
    high_ids = [
        item["id"]
        for item in auth_client.get(reverse("todo-list"), {"priority": HIGH_PRIORITY}).json()[
            "results"
        ]
    ]

    assert tagged_ids == [tagged.pk]
    assert progress_ids == [tagged.pk]
    assert high_ids == [tagged.pk]


@pytest.mark.django_db
def test_list_search_matches_title_and_description(auth_client: APIClient, auth_user: User) -> None:
    create_todo(auth_user, title="买牛奶", position=0)
    described = create_todo(auth_user, title="读书", position=1)
    described.description = "牛奶要买两盒"
    described.save()
    create_todo(auth_user, title="无关", position=2)

    response = auth_client.get(reverse("todo-list"), {"search": "牛奶"})

    assert [item["title"] for item in response.json()["results"]] == ["买牛奶", "读书"]


@pytest.mark.django_db
def test_list_filter_by_parent_id(auth_client: APIClient, auth_user: User) -> None:
    parent = create_todo(auth_user, title="父任务")
    child = create_todo(auth_user, title="子任务", parent=parent)

    response = auth_client.get(reverse("todo-list"), {"parent_id": parent.pk})

    assert [item["id"] for item in response.json()["results"]] == [child.pk]


@pytest.mark.django_db
def test_list_due_range_is_half_open(auth_client: APIClient, auth_user: User) -> None:
    boundary = timezone.now().replace(microsecond=0)
    earlier = create_todo(auth_user, title="边界当刻", due_at=boundary)
    later = create_todo(auth_user, title="晚一秒", due_at=boundary + timedelta(seconds=1))

    after_ids = [
        item["id"]
        for item in auth_client.get(
            reverse("todo-list"),
            {"due_after": (boundary + timedelta(seconds=1)).isoformat()},
        ).json()["results"]
    ]
    before_ids = [
        item["id"]
        for item in auth_client.get(
            reverse("todo-list"),
            {"due_before": (boundary + timedelta(seconds=1)).isoformat()},
        ).json()["results"]
    ]

    # due_after 含下界：恰好等于下界的待办不命中；due_before 不含上界：恰好等于上界的不命中。
    assert after_ids == [later.pk]
    assert before_ids == [earlier.pk]


@pytest.mark.django_db
def test_list_filter_overdue_only_hits_unfinished_past_todos(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    past = timezone.now() - timedelta(days=1)
    overdue = create_todo(auth_user, title="逾期未完成", due_at=past)
    done_past = create_todo(auth_user, title="已完成", status=TODO_STATUS_DONE, due_at=past)
    create_todo(auth_user, title="未来", due_at=timezone.now() + timedelta(days=1))
    create_todo(auth_user, title="无截止", position=3)

    matched = auth_client.get(reverse("todo-list"), {"overdue": "true"})
    rest = auth_client.get(reverse("todo-list"), {"overdue": "false"})

    assert [item["id"] for item in matched.json()["results"]] == [overdue.pk]
    assert {item["id"] for item in rest.json()["results"]} == {
        done_past.pk,
        Todo.objects.get(title="未来").pk,
        Todo.objects.get(title="无截止").pk,
    }


@pytest.mark.django_db
def test_retrieve_own_todo(auth_client: APIClient, auth_user: User) -> None:
    todo = create_todo(auth_user, title="标题")

    response = auth_client.get(reverse("todo-detail", args=[todo.pk]))

    assert response.status_code == 200
    assert set(response.json()) == TODO_FIELDS
    assert response.json()["title"] == "标题"


@pytest.mark.django_db
def test_retrieve_other_users_todo_returns_404(auth_client: APIClient) -> None:
    foreign = create_todo(create_other_user(), title="他人")

    response = auth_client.get(reverse("todo-detail", args=[foreign.pk]))

    assert response.status_code == 404


@pytest.mark.django_db
def test_update_todo_sets_and_clears_parent(auth_client: APIClient, auth_user: User) -> None:
    parent = create_todo(auth_user, title="父任务")
    child = create_todo(auth_user, title="子任务", position=1)

    attached = auth_client.patch(
        reverse("todo-detail", args=[child.pk]),
        {"parent_id": parent.pk},
        format="json",
    )
    assert attached.status_code == 200
    assert attached.json()["parent_id"] == parent.pk

    detached = auth_client.patch(
        reverse("todo-detail", args=[child.pk]),
        {"parent_id": None},
        format="json",
    )

    assert detached.status_code == 200
    assert detached.json()["parent_id"] is None
    assert Todo.objects.get(pk=child.pk).parent is None


@pytest.mark.django_db
def test_update_with_subtasks_cannot_become_subtask(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    parent = create_todo(auth_user, title="父任务")
    create_todo(auth_user, title="子任务", position=1, parent=parent)
    other = create_todo(auth_user, title="另一个", position=2)

    response = auth_client.patch(
        reverse("todo-detail", args=[parent.pk]),
        {"parent_id": other.pk},
        format="json",
    )

    assert response.status_code == 400
    assert response.json()["parent_id"] == ["该待办已有子任务，不能再作为其他待办的任务。"]
    assert Todo.objects.get(pk=parent.pk).parent is None


@pytest.mark.django_db
def test_update_completed_at_follows_status(auth_client: APIClient, auth_user: User) -> None:
    todo = create_todo(auth_user, title="标题")

    done = auth_client.patch(
        reverse("todo-detail", args=[todo.pk]),
        {"status": TODO_STATUS_DONE, "completed_at": None},
        format="json",
    )
    assert done.status_code == 200
    assert done.json()["completed_at"] is not None

    reopened = auth_client.patch(
        reverse("todo-detail", args=[todo.pk]),
        {"status": IN_PROGRESS},
        format="json",
    )

    assert reopened.status_code == 200
    assert reopened.json()["completed_at"] is None


@pytest.mark.django_db
def test_update_other_users_todo_returns_404(auth_client: APIClient) -> None:
    foreign = create_todo(create_other_user(), title="他人")

    response = auth_client.patch(
        reverse("todo-detail", args=[foreign.pk]),
        {"title": "篡改"},
        format="json",
    )

    assert response.status_code == 404
    assert Todo.objects.get(pk=foreign.pk).title == "他人"


@pytest.mark.django_db
def test_delete_todo_returns_204(auth_client: APIClient, auth_user: User) -> None:
    todo = create_todo(auth_user, title="待删除")

    response = auth_client.delete(reverse("todo-detail", args=[todo.pk]))

    assert response.status_code == 204
    assert not Todo.objects.filter(pk=todo.pk).exists()


@pytest.mark.django_db
def test_delete_todo_with_subtasks_cascades(auth_client: APIClient, auth_user: User) -> None:
    parent = create_todo(auth_user, title="父任务")
    child = create_todo(auth_user, title="子任务", position=1, parent=parent)

    response = auth_client.delete(reverse("todo-detail", args=[parent.pk]))

    assert response.status_code == 204
    assert not Todo.objects.filter(pk__in=[parent.pk, child.pk]).exists()


@pytest.mark.django_db
def test_delete_other_users_todo_returns_404(auth_client: APIClient) -> None:
    foreign = create_todo(create_other_user(), title="他人")

    response = auth_client.delete(reverse("todo-detail", args=[foreign.pk]))

    assert response.status_code == 404
    assert Todo.objects.filter(pk=foreign.pk).exists()


@pytest.mark.django_db
def test_move_to_done_sets_completed_at_and_rewrites_positions(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    moving = create_todo(auth_user, title="待移动", position=0)
    staying = create_todo(auth_user, title="留在待处理", position=1)
    existing_done = create_todo(auth_user, title="已存在", status=TODO_STATUS_DONE, position=0)

    response = auth_client.post(
        reverse("todo-move", args=[moving.pk]),
        {"status": TODO_STATUS_DONE, "ordered_ids": [existing_done.pk, moving.pk]},
        format="json",
    )

    assert response.status_code == 200
    body = response.json()
    assert [item["id"] for item in body] == [existing_done.pk, moving.pk]
    assert [item["position"] for item in body] == [0, 1]
    moved = Todo.objects.get(pk=moving.pk)
    assert moved.status == TODO_STATUS_DONE
    assert moved.completed_at is not None
    assert Todo.objects.get(pk=staying.pk).position == 1


@pytest.mark.django_db
def test_move_within_done_keeps_completed_at(auth_client: APIClient, auth_user: User) -> None:
    first = create_todo(auth_user, title="一", status=TODO_STATUS_DONE, position=0)
    second = create_todo(auth_user, title="二", status=TODO_STATUS_DONE, position=1)
    completed_at = Todo.objects.get(pk=first.pk).completed_at

    response = auth_client.post(
        reverse("todo-move", args=[first.pk]),
        {"status": TODO_STATUS_DONE, "ordered_ids": [second.pk, first.pk]},
        format="json",
    )

    assert response.status_code == 200
    assert [item["position"] for item in response.json()] == [0, 1]
    first.refresh_from_db()
    assert first.completed_at == completed_at
    assert Todo.objects.get(pk=second.pk).position == 0


@pytest.mark.django_db
def test_move_back_to_pending_clears_completed_at(auth_client: APIClient, auth_user: User) -> None:
    done = create_todo(auth_user, title="已完成", status=TODO_STATUS_DONE, position=0)
    pending = create_todo(auth_user, title="待处理", position=0)
    assert done.completed_at is None  # 直接经 ORM 建的对象没有派生完成时间

    Todo.objects.filter(pk=done.pk).update(completed_at=timezone.now())
    response = auth_client.post(
        reverse("todo-move", args=[done.pk]),
        {"status": TODO_STATUS_PENDING, "ordered_ids": [done.pk, pending.pk]},
        format="json",
    )

    assert response.status_code == 200
    assert [item["position"] for item in response.json()] == [0, 1]
    done.refresh_from_db()
    assert done.status == TODO_STATUS_PENDING
    assert done.completed_at is None


@pytest.mark.django_db
def test_move_within_pending_column_ignores_subtasks_of_other_parents(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    """列内排序只涉及同 parent 的顶级任务，其它父任务下的子任务不参与。"""
    first = create_todo(auth_user, title="一", position=0)
    second = create_todo(auth_user, title="二", position=1)
    # 父任务本身也是顶级任务，放到已完成列，避免混进待处理的顶级分组。
    parent = create_todo(auth_user, title="父任务", status=TODO_STATUS_DONE, position=0)
    child = create_todo(auth_user, title="子任务", position=0, parent=parent)
    before_child = snapshot([child])

    response = auth_client.post(
        reverse("todo-move", args=[first.pk]),
        {"status": TODO_STATUS_PENDING, "ordered_ids": [second.pk, first.pk]},
        format="json",
    )

    assert response.status_code == 200
    assert [item["id"] for item in response.json()] == [second.pk, first.pk]
    assert [item["position"] for item in response.json()] == [0, 1]
    assert Todo.objects.get(pk=second.pk).position == 0
    assert Todo.objects.get(pk=parent.pk).position == 0
    # 同状态的子任务属于另一个 parent 分组，位置与状态都不受影响。
    assert snapshot([child]) == before_child


@pytest.mark.django_db
def test_move_subtask_rejects_mixed_status_group(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    """子任务排序按「状态 + 父任务」分组，混入其它状态的主键必须拒绝。"""
    parent = create_todo(auth_user, title="父任务", position=0)
    pending_child = create_todo(auth_user, title="待处理子任务", position=0, parent=parent)
    done_child = create_todo(
        auth_user,
        title="已完成子任务",
        status=TODO_STATUS_DONE,
        position=1,
        parent=parent,
    )
    before = snapshot([pending_child, done_child])

    response = auth_client.post(
        reverse("todo-move", args=[pending_child.pk]),
        {"status": TODO_STATUS_PENDING, "ordered_ids": [pending_child.pk, done_child.pk]},
        format="json",
    )

    assert response.status_code == 400
    assert response.json() == ["ordered_ids 必须包含目标状态列下的全部待办。"]
    assert snapshot([pending_child, done_child]) == before


@pytest.mark.django_db
def test_move_across_columns_ignores_other_parent_groups_in_target(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    """目标列已有其它 parent 的待办（含子任务）时，仍只需要同 parent 集合。"""
    moving = create_todo(auth_user, title="待移动", position=0)
    existing_top = create_todo(auth_user, title="目标列顶级", status=IN_PROGRESS, position=0)
    parent = create_todo(auth_user, title="父任务", position=1)
    child = create_todo(auth_user, title="子任务", status=IN_PROGRESS, position=0, parent=parent)
    before_child = snapshot([child])

    response = auth_client.post(
        reverse("todo-move", args=[moving.pk]),
        {"status": IN_PROGRESS, "ordered_ids": [moving.pk, existing_top.pk]},
        format="json",
    )

    assert response.status_code == 200
    assert [item["id"] for item in response.json()] == [moving.pk, existing_top.pk]
    assert [item["position"] for item in response.json()] == [0, 1]
    moved = Todo.objects.get(pk=moving.pk)
    assert moved.status == IN_PROGRESS
    assert moved.position == 0
    assert Todo.objects.get(pk=existing_top.pk).position == 1
    assert snapshot([child]) == before_child


@pytest.mark.django_db
def test_move_subtask_within_its_parent_group(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    """子任务列内排序只看同一父任务下的子任务，顶级任务不参与。"""
    parent = create_todo(auth_user, title="父任务", position=0)
    first_child = create_todo(auth_user, title="子任务一", position=0, parent=parent)
    second_child = create_todo(auth_user, title="子任务二", position=1, parent=parent)
    top_level = create_todo(auth_user, title="顶级任务", position=1)
    before_top = snapshot([top_level])

    response = auth_client.post(
        reverse("todo-move", args=[first_child.pk]),
        {"status": TODO_STATUS_PENDING, "ordered_ids": [second_child.pk, first_child.pk]},
        format="json",
    )

    assert response.status_code == 200
    assert [item["position"] for item in response.json()] == [0, 1]
    assert Todo.objects.get(pk=second_child.pk).position == 0
    assert Todo.objects.get(pk=first_child.pk).position == 1
    assert snapshot([top_level]) == before_top


@pytest.mark.django_db
def test_move_subtask_across_columns_ignores_top_level_targets(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    """子任务跨列移动时，目标列里的顶级待办不属于同一 parent 分组。"""
    parent = create_todo(auth_user, title="父任务", position=0)
    moving_child = create_todo(auth_user, title="待完成子任务", position=0, parent=parent)
    done_child = create_todo(
        auth_user,
        title="已完成子任务",
        status=TODO_STATUS_DONE,
        position=0,
        parent=parent,
    )
    top_done = create_todo(auth_user, title="已完成顶级", status=TODO_STATUS_DONE, position=0)
    before_top = snapshot([top_done])

    response = auth_client.post(
        reverse("todo-move", args=[moving_child.pk]),
        {"status": TODO_STATUS_DONE, "ordered_ids": [done_child.pk, moving_child.pk]},
        format="json",
    )

    assert response.status_code == 200
    assert [item["position"] for item in response.json()] == [0, 1]
    moved = Todo.objects.get(pk=moving_child.pk)
    assert moved.status == TODO_STATUS_DONE
    assert moved.position == 1
    assert moved.completed_at is not None
    assert snapshot([top_done]) == before_top


@pytest.mark.django_db
def test_move_with_ids_from_another_parent_group_returns_400(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    """数量对得上但混入其它 parent 分组的 ID 同样要拒绝。"""
    moving = create_todo(auth_user, title="待移动", position=0)
    parent = create_todo(auth_user, title="父任务", position=1)
    child_done = create_todo(
        auth_user,
        title="子任务",
        status=TODO_STATUS_DONE,
        position=0,
        parent=parent,
    )
    before = snapshot([moving, child_done])

    response = auth_client.post(
        reverse("todo-move", args=[moving.pk]),
        {"status": TODO_STATUS_DONE, "ordered_ids": [moving.pk, child_done.pk]},
        format="json",
    )

    assert response.status_code == 400
    assert response.json() == ["ordered_ids 必须包含目标状态列下的全部待办。"]
    assert snapshot([moving, child_done]) == before


@pytest.mark.django_db
def test_move_with_duplicate_ids_returns_400_and_keeps_state(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    todo = create_todo(auth_user, title="待办")
    before = snapshot([todo])

    response = auth_client.post(
        reverse("todo-move", args=[todo.pk]),
        {"status": TODO_STATUS_DONE, "ordered_ids": [todo.pk, todo.pk]},
        format="json",
    )

    assert response.status_code == 400
    assert response.json() == ["ordered_ids 中不能包含重复的待办 ID。"]
    assert snapshot([todo]) == before


@pytest.mark.django_db
def test_move_with_foreign_id_returns_400_and_keeps_state(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    todo = create_todo(auth_user, title="待办")
    foreign = create_todo(create_other_user(), title="他人")
    before = snapshot([todo])

    response = auth_client.post(
        reverse("todo-move", args=[todo.pk]),
        {"status": TODO_STATUS_DONE, "ordered_ids": [todo.pk, foreign.pk]},
        format="json",
    )

    assert response.status_code == 400
    assert response.json() == ["ordered_ids 中存在不属于当前用户的待办 ID。"]
    assert snapshot([todo]) == before
    assert Todo.objects.get(pk=foreign.pk).status == TODO_STATUS_PENDING


@pytest.mark.django_db
def test_move_with_incomplete_ids_returns_400_and_keeps_state(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    moving = create_todo(auth_user, title="待移动")
    existing_done = create_todo(auth_user, title="已存在", status=TODO_STATUS_DONE, position=0)
    before = snapshot([moving, existing_done])

    response = auth_client.post(
        reverse("todo-move", args=[moving.pk]),
        {"status": TODO_STATUS_DONE, "ordered_ids": [moving.pk]},
        format="json",
    )

    assert response.status_code == 400
    assert response.json() == ["ordered_ids 必须包含目标状态列下的全部待办。"]
    assert snapshot([moving, existing_done]) == before


@pytest.mark.django_db
def test_move_with_invalid_status_returns_400(auth_client: APIClient, auth_user: User) -> None:
    todo = create_todo(auth_user, title="待办")
    before = snapshot([todo])

    response = auth_client.post(
        reverse("todo-move", args=[todo.pk]),
        {"status": "blocked", "ordered_ids": [todo.pk]},
        format="json",
    )

    assert response.status_code == 400
    assert response.json()["status"] == ["状态不在允许范围内。"]
    assert snapshot([todo]) == before


@pytest.mark.django_db
def test_move_other_users_todo_returns_404(auth_client: APIClient) -> None:
    foreign = create_todo(create_other_user(), title="他人")

    response = auth_client.post(
        reverse("todo-move", args=[foreign.pk]),
        {"status": TODO_STATUS_DONE, "ordered_ids": [foreign.pk]},
        format="json",
    )

    assert response.status_code == 404
    assert Todo.objects.get(pk=foreign.pk).status == TODO_STATUS_PENDING


@pytest.mark.django_db
def test_convert_to_todo_appends_to_status_group(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    create_todo(auth_user, title="已完成一", status=TODO_STATUS_DONE, position=0)
    note = StickyNote.objects.create(owner=auth_user, title="来源", position=0)

    response = auth_client.post(
        reverse("stickynote-convert-to-todo", args=[note.pk]),
        {"status": TODO_STATUS_DONE},
        format="json",
    )

    assert response.status_code == 200
    todo = Todo.objects.get(pk=response.json()["todo"]["id"])
    assert todo.status == TODO_STATUS_DONE
    assert todo.position == 1
    assert todo.completed_at is not None


@pytest.mark.django_db
def test_convert_to_todo_position_ignores_subtask_group(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    """便签转出的待办是顶级任务，位置只与顶级任务分组比较。"""
    create_todo(auth_user, title="已完成顶级", status=TODO_STATUS_DONE, position=0)
    parent = create_todo(auth_user, title="父任务")
    create_todo(auth_user, title="已完成子任务", status=TODO_STATUS_DONE, position=5, parent=parent)
    note = StickyNote.objects.create(owner=auth_user, title="来源", position=0)

    response = auth_client.post(
        reverse("stickynote-convert-to-todo", args=[note.pk]),
        {"status": TODO_STATUS_DONE},
        format="json",
    )

    assert response.status_code == 200
    todo = Todo.objects.get(pk=response.json()["todo"]["id"])
    assert todo.parent_id is None
    assert todo.position == 1


@pytest.mark.django_db
def test_perform_update_rechecks_one_level_parent(auth_user: User) -> None:
    """视图层兜底：绕过序列化器的更新载荷同样会被一层子任务规则拦下。"""

    class _StubSerializer:
        """模拟已取到实例、准备写入父任务的更新载荷。"""

        def __init__(self, instance: Todo, parent: Todo) -> None:
            self.instance = instance
            self.validated_data: dict[str, object] = {"parent": parent}

    parent = create_todo(auth_user, title="父任务")
    create_todo(auth_user, title="子任务", position=1, parent=parent)
    other = create_todo(auth_user, title="另一个", position=2)
    view = TodoViewSet()
    # 兜底路径不读取请求内容，这里只占位避免属性缺失。
    view.request = APIRequestFactory().post("/")  # type: ignore[assignment]

    with pytest.raises(serializers.ValidationError) as excinfo:
        view.perform_update(
            cast("BaseSerializer[Todo]", _StubSerializer(parent, other)),
        )

    assert excinfo.value.detail == ["该待办已有子任务，不能再作为其他待办的任务。"]


@pytest.mark.django_db
def test_todo_serializer_exposes_parent_id_read_only_source(auth_user: User) -> None:
    parent = create_todo(auth_user, title="父任务")
    child = create_todo(auth_user, title="子任务", parent=parent)

    data = TodoSerializer(child).data

    assert data["parent_id"] == parent.pk
    assert data["source_sticky_note_id"] is None


@pytest.mark.django_db
def test_create_recurring_todo_returns_time_window_and_rule(
    auth_client: APIClient,
) -> None:
    response = auth_client.post(
        reverse("todo-list"),
        {
            "title": "每周复盘",
            "starts_at": at_utc(2).isoformat(),
            "due_at": at_utc(2, 10).isoformat(),
            "rrule": "FREQ=WEEKLY;BYDAY=MO,WE,FR",
        },
        format="json",
    )

    assert response.status_code == 201
    payload = response.json()
    assert set(payload) == TODO_FIELDS
    assert payload["rrule"] == "FREQ=WEEKLY;BYDAY=MO,WE,FR"
    assert datetime.fromisoformat(payload["starts_at"]) == at_utc(2)
    assert datetime.fromisoformat(payload["due_at"]) == at_utc(2, 10)

    todo = Todo.objects.get(pk=payload["id"])
    assert todo.starts_at == at_utc(2)
    assert todo.rrule == "FREQ=WEEKLY;BYDAY=MO,WE,FR"

    # 详情接口同样回读两个新字段，保证序列化往返一致。
    detail = auth_client.get(reverse("todo-detail", args=[todo.pk]))
    assert detail.json()["rrule"] == todo.rrule
    assert datetime.fromisoformat(detail.json()["starts_at"]) == todo.starts_at


@pytest.mark.django_db
def test_create_with_invalid_rrule_returns_400(auth_client: APIClient) -> None:
    response = auth_client.post(
        reverse("todo-list"),
        {
            "title": "标题",
            "starts_at": at_utc(2).isoformat(),
            "due_at": at_utc(2, 10).isoformat(),
            "rrule": "FREQ=NOPE",
        },
        format="json",
    )

    assert response.status_code == 400
    assert response.json()["rrule"] == ["重复规则无法解析，请检查 RRULE 语法。"]
    assert not Todo.objects.exists()


@pytest.mark.django_db
def test_create_recurring_todo_without_time_window_returns_400(
    auth_client: APIClient,
) -> None:
    missing_start = auth_client.post(
        reverse("todo-list"),
        {"title": "缺开始", "rrule": DAILY_RULE, "due_at": at_utc(2, 10).isoformat()},
        format="json",
    )
    missing_due = auth_client.post(
        reverse("todo-list"),
        {"title": "缺截止", "rrule": DAILY_RULE, "starts_at": at_utc(2).isoformat()},
        format="json",
    )

    assert missing_start.status_code == 400
    assert missing_start.json()["starts_at"] == ["重复任务必须设置开始时间。"]
    assert missing_due.status_code == 400
    assert missing_due.json()["due_at"] == ["重复任务必须设置截止时间。"]
    assert not Todo.objects.exists()


@pytest.mark.django_db
def test_create_single_todo_with_starts_at_returns_400(auth_client: APIClient) -> None:
    response = auth_client.post(
        reverse("todo-list"),
        {"title": "单次任务", "starts_at": at_utc(2).isoformat()},
        format="json",
    )

    assert response.status_code == 400
    assert response.json()["starts_at"] == ["单次任务不需要开始时间，请先设置重复规则。"]
    assert not Todo.objects.exists()


@pytest.mark.django_db
def test_update_clearing_rrule_requires_clearing_starts_at(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    todo = create_todo(
        auth_user,
        title="每日站会",
        starts_at=at_utc(2),
        due_at=at_utc(2, 10),
        rrule=DAILY_RULE,
    )

    blocked = auth_client.patch(
        reverse("todo-detail", args=[todo.pk]),
        {"rrule": ""},
        format="json",
    )
    assert blocked.status_code == 400
    assert blocked.json()["starts_at"] == ["单次任务不需要开始时间，请先设置重复规则。"]

    cleared = auth_client.patch(
        reverse("todo-detail", args=[todo.pk]),
        {"rrule": "", "starts_at": None},
        format="json",
    )

    assert cleared.status_code == 200
    assert cleared.json()["rrule"] == ""
    assert cleared.json()["starts_at"] is None
    todo.refresh_from_db()
    assert todo.starts_at is None
    assert todo.rrule == ""


@pytest.mark.django_db
@freeze_time("2026-03-02 09:30:00")
def test_completing_recurring_todo_rolls_to_next_instance(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    todo = create_todo(
        auth_user,
        title="每日站会",
        starts_at=at_utc(2),
        due_at=at_utc(2, 10),
        rrule=DAILY_RULE,
    )

    response = auth_client.patch(
        reverse("todo-detail", args=[todo.pk]),
        {"status": TODO_STATUS_DONE},
        format="json",
    )

    assert response.status_code == 200
    payload = response.json()
    # 重复任务不会进入已完成：完成即滚动到下一次实例。
    assert payload["status"] == TODO_STATUS_PENDING
    assert payload["completed_at"] is not None
    todo.refresh_from_db()
    assert todo.status == TODO_STATUS_PENDING
    assert todo.starts_at == at_utc(3)
    assert todo.due_at == at_utc(3, 10)
    # 时间段长度保持不变。
    assert todo.due_at - todo.starts_at == timedelta(hours=1)
    # 完成时间记录本次完成时刻，而不是下一次实例的时间。
    assert todo.completed_at == at_utc(2, 9) + timedelta(minutes=30)
    assert todo.rrule == DAILY_RULE


@pytest.mark.django_db
@freeze_time("2026-03-02 09:30:00")
def test_completing_overdue_recurring_todo_rolls_from_now(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    """本段早已过期时从当前时间起算，不会逐个补算历史实例。"""
    todo = create_todo(
        auth_user,
        title="过期习惯",
        starts_at=at_utc(1, month=2),
        due_at=at_utc(1, 10, month=2),
        rrule=DAILY_RULE,
    )

    response = auth_client.patch(
        reverse("todo-detail", args=[todo.pk]),
        {"status": TODO_STATUS_DONE},
        format="json",
    )

    assert response.status_code == 200
    todo.refresh_from_db()
    assert todo.starts_at == at_utc(3)
    assert todo.due_at == at_utc(3, 10)


@pytest.mark.django_db
@freeze_time("2026-03-02 09:30:00")
def test_completing_recurring_todo_twice_rolls_once_per_completion(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    todo = create_todo(
        auth_user,
        title="每日站会",
        starts_at=at_utc(2),
        due_at=at_utc(2, 10),
        rrule=DAILY_RULE,
    )

    first = auth_client.patch(
        reverse("todo-detail", args=[todo.pk]),
        {"status": TODO_STATUS_DONE},
        format="json",
    )
    second = auth_client.patch(
        reverse("todo-detail", args=[todo.pk]),
        {"status": TODO_STATUS_DONE},
        format="json",
    )

    assert first.status_code == 200
    assert second.status_code == 200
    todo.refresh_from_db()
    assert todo.starts_at == at_utc(4)
    assert todo.due_at == at_utc(4, 10)


@pytest.mark.django_db
@freeze_time("2026-03-02 09:30:00")
def test_completing_recurring_todo_with_exhausted_rule_marks_done(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    """规则已无下一次实例时按普通任务完成，时间段保持原样。"""
    todo = create_todo(
        auth_user,
        title="一次性重复",
        starts_at=at_utc(2),
        due_at=at_utc(2, 10),
        rrule="FREQ=DAILY;COUNT=1",
    )

    response = auth_client.patch(
        reverse("todo-detail", args=[todo.pk]),
        {"status": TODO_STATUS_DONE},
        format="json",
    )

    assert response.status_code == 200
    todo.refresh_from_db()
    assert todo.status == TODO_STATUS_DONE
    assert todo.completed_at is not None
    assert todo.starts_at == at_utc(2)
    assert todo.due_at == at_utc(2, 10)


@pytest.mark.django_db
@freeze_time("2026-03-02 09:30:00")
def test_move_recurring_todo_to_done_rolls_to_next_instance(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    recurring = create_todo(
        auth_user,
        title="每周复盘",
        position=0,
        starts_at=at_utc(2),
        due_at=at_utc(2, 10),
        rrule="FREQ=WEEKLY",
    )
    existing_done = create_todo(auth_user, title="已存在", status=TODO_STATUS_DONE, position=0)

    response = auth_client.post(
        reverse("todo-move", args=[recurring.pk]),
        {"status": TODO_STATUS_DONE, "ordered_ids": [existing_done.pk, recurring.pk]},
        format="json",
    )

    assert response.status_code == 200
    body = response.json()
    assert [item["id"] for item in body] == [existing_done.pk, recurring.pk]
    # 拖进已完成等同于完成本次实例，响应里状态已经回到待处理。
    assert body[1]["status"] == TODO_STATUS_PENDING
    recurring.refresh_from_db()
    assert recurring.status == TODO_STATUS_PENDING
    assert recurring.completed_at is not None
    assert recurring.starts_at == at_utc(9)
    assert recurring.due_at == at_utc(9, 10)


@pytest.mark.django_db
@freeze_time("2026-03-02 09:30:00")
def test_move_recurring_todo_with_exhausted_rule_stays_done(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    recurring = create_todo(
        auth_user,
        title="一次性重复",
        starts_at=at_utc(2),
        due_at=at_utc(2, 10),
        rrule="FREQ=DAILY;COUNT=1",
    )

    response = auth_client.post(
        reverse("todo-move", args=[recurring.pk]),
        {"status": TODO_STATUS_DONE, "ordered_ids": [recurring.pk]},
        format="json",
    )

    assert response.status_code == 200
    recurring.refresh_from_db()
    assert recurring.status == TODO_STATUS_DONE
    assert recurring.completed_at is not None
    assert recurring.starts_at == at_utc(2)


@pytest.mark.django_db
@freeze_time("2026-03-02 09:30:00")
def test_update_other_users_recurring_todo_returns_404(auth_client: APIClient) -> None:
    foreign = create_todo(
        create_other_user(),
        title="他人重复",
        starts_at=at_utc(2),
        due_at=at_utc(2, 10),
        rrule=DAILY_RULE,
    )

    response = auth_client.patch(
        reverse("todo-detail", args=[foreign.pk]),
        {"status": TODO_STATUS_DONE},
        format="json",
    )

    assert response.status_code == 404
    foreign.refresh_from_db()
    assert foreign.status == TODO_STATUS_PENDING
    assert foreign.starts_at == at_utc(2)
