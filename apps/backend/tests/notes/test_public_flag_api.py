"""公开字段写接口测试：笔记与文件夹的 PATCH 切换、默认值、校验与跨用户隔离。"""

from __future__ import annotations

from typing import TYPE_CHECKING

import allure
import pytest
from django.contrib.auth.models import User
from django.urls import reverse

from notes.models.folder import Folder
from notes.models.note import Note

if TYPE_CHECKING:
    from rest_framework.test import APIClient

pytestmark = [
    allure.epic("笔记"),
    allure.feature("公开字段接口"),
    allure.label("layer", "integration"),
    allure.severity(allure.severity_level.CRITICAL),
]


def create_other_user(username: str = "stranger") -> User:
    """创建另一名用户，用于验证跨用户隔离。"""
    return User.objects.create_user(username=username, password="pw")  # noqa: S106 - 测试专用口令


@pytest.mark.django_db
def test_note_defaults_to_private_and_patch_toggles_public(
    auth_client: APIClient,
) -> None:
    created = auth_client.post(
        reverse("note-list"),
        {"title": "默认私有", "content_md": "# 内容"},
        format="json",
    )
    assert created.status_code == 201
    assert created.json()["is_public"] is False

    note_id = created.json()["id"]
    toggled = auth_client.patch(
        reverse("note-detail", args=[note_id]),
        {"is_public": True},
        format="json",
    )
    assert toggled.status_code == 200
    assert toggled.json()["is_public"] is True
    assert Note.objects.get(pk=note_id).is_public is True

    kept = auth_client.patch(
        reverse("note-detail", args=[note_id]),
        {"title": "只改标题"},
        format="json",
    )
    assert kept.status_code == 200
    assert kept.json()["is_public"] is True


@pytest.mark.django_db
def test_note_patch_rejects_non_boolean_is_public(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    note = Note.objects.create(owner=auth_user, title="笔记", content_md="# 内容", position=0)

    response = auth_client.patch(
        reverse("note-detail", args=[note.pk]),
        {"is_public": "不合法"},
        format="json",
    )

    assert response.status_code == 400
    assert "is_public" in response.json()


@pytest.mark.django_db
def test_note_patch_other_users_is_public_returns_404(
    auth_client: APIClient,
    auth_user: User,  # noqa: ARG001 - 依赖夹具创建并认证当前用户
) -> None:
    foreign = Note.objects.create(
        owner=create_other_user(),
        title="他人笔记",
        content_md="# 内容",
        position=0,
    )

    response = auth_client.patch(
        reverse("note-detail", args=[foreign.pk]),
        {"is_public": True},
        format="json",
    )

    assert response.status_code == 404
    foreign.refresh_from_db()
    assert foreign.is_public is False


@pytest.mark.django_db
def test_folder_defaults_to_private_and_patch_toggles_public(
    auth_client: APIClient,
) -> None:
    created = auth_client.post(reverse("folder-list"), {"name": "默认私有"}, format="json")
    assert created.status_code == 201
    assert created.json()["is_public"] is False

    folder_id = created.json()["id"]
    toggled = auth_client.patch(
        reverse("folder-detail", args=[folder_id]),
        {"is_public": True},
        format="json",
    )
    assert toggled.status_code == 200
    assert toggled.json()["is_public"] is True
    assert Folder.objects.get(pk=folder_id).is_public is True

    kept = auth_client.patch(
        reverse("folder-detail", args=[folder_id]),
        {"name": "只改名称"},
        format="json",
    )
    assert kept.status_code == 200
    assert kept.json()["is_public"] is True


@pytest.mark.django_db
def test_folder_patch_rejects_non_boolean_is_public(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    folder = Folder.objects.create(owner=auth_user, name="文件夹", position=0)

    response = auth_client.patch(
        reverse("folder-detail", args=[folder.pk]),
        {"is_public": "不合法"},
        format="json",
    )

    assert response.status_code == 400
    assert "is_public" in response.json()


@pytest.mark.django_db
def test_folder_patch_other_users_is_public_returns_404(
    auth_client: APIClient,
    auth_user: User,  # noqa: ARG001 - 依赖夹具创建并认证当前用户
) -> None:
    foreign = Folder.objects.create(owner=create_other_user(), name="他人文件夹", position=0)

    response = auth_client.patch(
        reverse("folder-detail", args=[foreign.pk]),
        {"is_public": True},
        format="json",
    )

    assert response.status_code == 404
    foreign.refresh_from_db()
    assert foreign.is_public is False
