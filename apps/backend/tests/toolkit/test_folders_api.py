"""文件夹接口测试：CRUD、同级排序分配、跨用户隔离、防环拒绝与删除策略。

删除策略本身在模型层实现，这里只断言接口层的行为：调用删除接口后子文件夹上移、
笔记移回根目录且笔记本体不被删除。
"""

from __future__ import annotations

from typing import TYPE_CHECKING

import allure
import pytest
from django.contrib.auth.models import User
from django.urls import reverse
from rest_framework.test import APIClient

from toolkit.models.folder import Folder
from toolkit.models.note import Note
from toolkit.services.folder import (
    FOLDER_PARENT_DESCENDANT_MESSAGE,
    FOLDER_PARENT_SELF_MESSAGE,
)

if TYPE_CHECKING:
    from rest_framework.response import Response

pytestmark = [
    allure.epic("笔记"),
    allure.feature("文件夹接口"),
    allure.label("layer", "integration"),
    allure.severity(allure.severity_level.CRITICAL),
]

# 文件夹读接口的完整字段集合，用于断言响应契约不漂移。
FOLDER_FIELDS = {"id", "parent_id", "name", "position", "created_at", "updated_at"}

FOREIGN_PARENT_ERROR = "只能把文件夹挂到当前用户自己的文件夹下。"


def create_folder(
    owner: User,
    *,
    name: str = "文件夹",
    parent: Folder | None = None,
    position: int = 0,
) -> Folder:
    """直接经 ORM 建一个文件夹，供需要预置层级的用例复用。"""
    return Folder.objects.create(owner=owner, name=name, parent=parent, position=position)


def create_note(owner: User, folder: Folder | None) -> Note:
    """直接经 ORM 建一条归属指定文件夹的笔记。"""
    return Note.objects.create(owner=owner, title="笔记", content_md="# 内容", folder=folder)


def create_other_user(username: str = "stranger") -> User:
    """创建另一名用户，用于验证跨用户隔离。"""
    return User.objects.create_user(username=username, password="pw")  # noqa: S106 - 测试专用口令


def names_of(response: Response) -> list[str]:
    """从分页响应中提取名称列表，便于断言筛选与排序结果。"""
    return [item["name"] for item in response.data["results"]]


@pytest.mark.django_db
def test_list_requires_authentication() -> None:
    response = APIClient().get(reverse("folder-list"))

    assert response.status_code == 401


@pytest.mark.django_db
def test_create_folder_returns_contract_fields(auth_client: APIClient, auth_user: User) -> None:
    response = auth_client.post(
        reverse("folder-list"),
        {"name": "工作", "position": 99},
        format="json",
    )

    assert response.status_code == 201
    body = response.json()
    assert set(body) == FOLDER_FIELDS
    assert body["name"] == "工作"
    assert body["parent_id"] is None
    # ``position`` 由服务端维护：客户端传 99 被忽略，根级第一条从 0 开始。
    assert body["position"] == 0
    assert Folder.objects.get(pk=body["id"]).owner == auth_user


@pytest.mark.django_db
def test_create_appends_position_within_same_parent(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    root = auth_user.folders.create(name="根", position=0)
    other_root = auth_user.folders.create(name="根二", position=1)
    # 另一个根级文件夹不参与根级的位置计算，其子文件夹单独成组。
    child_parent = auth_user.folders.create(name="另一个父级", position=2)

    first_child = auth_client.post(
        reverse("folder-list"),
        {"name": "子一", "parent_id": root.pk},
        format="json",
    )
    second_child = auth_client.post(
        reverse("folder-list"),
        {"name": "子二", "parent_id": root.pk},
        format="json",
    )
    nested = auth_client.post(
        reverse("folder-list"),
        {"name": "孙级", "parent_id": child_parent.pk},
        format="json",
    )

    assert first_child.json()["position"] == 0
    assert second_child.json()["position"] == 1
    # 新父级下没有同级记录时从 0 重新计数。
    assert nested.json()["position"] == 0
    assert other_root.position == 1


@pytest.mark.django_db
def test_list_only_returns_own_folders_sorted_by_position(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    create_folder(auth_user, name="第二", position=1)
    create_folder(auth_user, name="第一", position=0)
    create_folder(create_other_user(), name="他人文件夹", position=0)

    response = auth_client.get(reverse("folder-list"))

    assert response.status_code == 200
    assert names_of(response) == ["第一", "第二"]


@pytest.mark.django_db
def test_retrieve_other_user_folder_returns_404(
    auth_client: APIClient,
    auth_user: User,  # noqa: ARG001 - 依赖夹具创建并认证当前用户
) -> None:
    foreign = create_folder(create_other_user(), name="他人文件夹")

    response = auth_client.get(reverse("folder-detail", args=[foreign.pk]))

    assert response.status_code == 404


@pytest.mark.django_db
def test_patch_renames_folder(auth_client: APIClient, auth_user: User) -> None:
    folder = create_folder(auth_user, name="旧名")

    response = auth_client.patch(
        reverse("folder-detail", args=[folder.pk]),
        {"name": "新名"},
        format="json",
    )

    assert response.status_code == 200
    assert response.json()["name"] == "新名"
    folder.refresh_from_db()
    assert folder.name == "新名"


@pytest.mark.django_db
def test_put_is_not_allowed(auth_client: APIClient, auth_user: User) -> None:
    folder = create_folder(auth_user)

    response = auth_client.put(
        reverse("folder-detail", args=[folder.pk]),
        {"name": "整体替换"},
        format="json",
    )

    assert response.status_code == 405


@pytest.mark.django_db
def test_patch_moves_folder_to_root(auth_client: APIClient, auth_user: User) -> None:
    root = create_folder(auth_user, name="根")
    child = create_folder(auth_user, name="子", parent=root)

    response = auth_client.patch(
        reverse("folder-detail", args=[child.pk]),
        {"parent_id": None},
        format="json",
    )

    assert response.status_code == 200
    assert response.json()["parent_id"] is None
    child.refresh_from_db()
    assert child.parent_id is None


@pytest.mark.django_db
def test_create_rejects_other_users_parent(auth_client: APIClient, auth_user: User) -> None:
    foreign = create_folder(create_other_user(), name="他人文件夹")

    response = auth_client.post(
        reverse("folder-list"),
        {"name": "子文件夹", "parent_id": foreign.pk},
        format="json",
    )

    assert response.status_code == 400
    assert response.json() == {"parent_id": [FOREIGN_PARENT_ERROR]}
    assert not auth_user.folders.exists()


@pytest.mark.django_db
def test_patch_rejects_self_as_parent(auth_client: APIClient, auth_user: User) -> None:
    folder = create_folder(auth_user, name="自己")

    response = auth_client.patch(
        reverse("folder-detail", args=[folder.pk]),
        {"parent_id": folder.pk},
        format="json",
    )

    assert response.status_code == 400
    assert response.json() == {"parent_id": [FOLDER_PARENT_SELF_MESSAGE]}
    folder.refresh_from_db()
    assert folder.parent_id is None


@pytest.mark.django_db
def test_patch_rejects_descendant_as_parent(auth_client: APIClient, auth_user: User) -> None:
    root = create_folder(auth_user, name="根")
    child = create_folder(auth_user, name="子", parent=root)
    grandchild = create_folder(auth_user, name="孙", parent=child)

    response = auth_client.patch(
        reverse("folder-detail", args=[root.pk]),
        {"parent_id": grandchild.pk},
        format="json",
    )

    assert response.status_code == 400
    assert response.json() == {"parent_id": [FOLDER_PARENT_DESCENDANT_MESSAGE]}
    root.refresh_from_db()
    assert root.parent_id is None


@pytest.mark.django_db
def test_delete_moves_children_to_parent_and_notes_to_root(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    parent = create_folder(auth_user, name="父")
    child = create_folder(auth_user, name="子", parent=parent)
    note = create_note(auth_user, parent)

    response = auth_client.delete(reverse("folder-detail", args=[parent.pk]))

    assert response.status_code == 204
    assert not Folder.objects.filter(pk=parent.pk).exists()
    child.refresh_from_db()
    # 父在根级，删除后子文件夹一并成为根级。
    assert child.parent_id is None
    # 笔记回到根目录且本体保留。
    note.refresh_from_db()
    assert note.folder_id is None


@pytest.mark.django_db
def test_delete_moves_children_to_grandparent(auth_client: APIClient, auth_user: User) -> None:
    grandparent = create_folder(auth_user, name="祖父")
    parent = create_folder(auth_user, name="父", parent=grandparent)
    child = create_folder(auth_user, name="子", parent=parent)

    response = auth_client.delete(reverse("folder-detail", args=[parent.pk]))

    assert response.status_code == 204
    child.refresh_from_db()
    assert child.parent_id == grandparent.pk
