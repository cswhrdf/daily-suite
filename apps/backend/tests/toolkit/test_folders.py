"""文件夹模型与服务测试：层级、删除策略、查询集删除与防环校验。"""

from __future__ import annotations

from typing import TYPE_CHECKING

import allure
import pytest
from rest_framework import serializers

from toolkit.models.folder import FOLDER_UNTITLED, Folder
from toolkit.models.note import Note
from toolkit.services.folder import (
    FOLDER_PARENT_DESCENDANT_MESSAGE,
    FOLDER_PARENT_SELF_MESSAGE,
    validate_folder_parent,
)

if TYPE_CHECKING:
    from django.contrib.auth.models import User

pytestmark = [
    allure.epic("笔记"),
    allure.feature("文件夹层级与删除策略"),
    allure.label("layer", "unit"),
    allure.severity(allure.severity_level.NORMAL),
]


def create_folder(
    owner: User,
    *,
    name: str = "文件夹",
    parent: Folder | None = None,
    position: int = 0,
) -> Folder:
    """直接经 ORM 建一个文件夹。"""
    return Folder.objects.create(owner=owner, name=name, parent=parent, position=position)


def create_note(owner: User, folder: Folder | None, *, title: str = "笔记") -> Note:
    """直接经 ORM 建一条归属指定文件夹的笔记。"""
    return Note.objects.create(
        owner=owner,
        title=title,
        content_md="# 内容",
        folder=folder,
        position=0,
    )


@pytest.mark.django_db
def test_str_returns_name(auth_user: User) -> None:
    folder = create_folder(auth_user, name="工作")

    assert str(folder) == "工作"


@pytest.mark.django_db
def test_str_falls_back_when_name_blank(auth_user: User) -> None:
    folder = create_folder(auth_user, name="")

    assert str(folder) == FOLDER_UNTITLED


@pytest.mark.django_db
def test_model_delete_moves_children_to_grandparent_and_notes_to_root(auth_user: User) -> None:
    root = create_folder(auth_user, name="根")
    middle = create_folder(auth_user, name="中", parent=root)
    leaf = create_folder(auth_user, name="叶", parent=middle)
    middle_note = create_note(auth_user, middle, title="中笔记")
    leaf_note = create_note(auth_user, leaf, title="叶笔记")

    middle.delete()

    assert not Folder.objects.filter(pk=middle.pk).exists()
    leaf.refresh_from_db()
    middle_note.refresh_from_db()
    leaf_note.refresh_from_db()
    assert leaf.parent_id == root.pk
    assert middle_note.folder_id is None
    # 子文件夹本身保留，其下笔记仍归属该子文件夹。
    assert leaf_note.folder_id == leaf.pk
    assert Note.objects.filter(pk__in=[middle_note.pk, leaf_note.pk]).count() == 2


@pytest.mark.django_db
def test_model_delete_at_root_moves_children_and_notes_to_root(auth_user: User) -> None:
    root = create_folder(auth_user, name="根")
    child = create_folder(auth_user, name="子", parent=root)
    note = create_note(auth_user, root)

    root.delete()

    child.refresh_from_db()
    note.refresh_from_db()
    assert child.parent_id is None
    assert note.folder_id is None


@pytest.mark.django_db
def test_queryset_delete_batch_moves_children_to_outer_parent(auth_user: User) -> None:
    root = create_folder(auth_user, name="根")
    middle = create_folder(auth_user, name="中", parent=root)
    leaf = create_folder(auth_user, name="叶", parent=middle)
    note = create_note(auth_user, middle)

    Folder.objects.filter(pk__in=[root.pk, middle.pk]).delete()

    assert not Folder.objects.filter(pk__in=[root.pk, middle.pk]).exists()
    leaf.refresh_from_db()
    note.refresh_from_db()
    assert leaf.parent_id is None
    assert note.folder_id is None


@pytest.mark.django_db
def test_queryset_delete_with_cycle_falls_back_to_root(auth_user: User) -> None:
    left = create_folder(auth_user, name="左")
    right = create_folder(auth_user, name="右", parent=left)
    # 直接改写外键绕过业务校验，构造数据库层的异常环来验证兜底逻辑。
    Folder.objects.filter(pk=left.pk).update(parent_id=right.pk)

    Folder.objects.filter(pk__in=[left.pk, right.pk]).delete()

    assert not Folder.objects.filter(pk__in=[left.pk, right.pk]).exists()


@pytest.mark.django_db
def test_queryset_delete_of_empty_set_deletes_nothing() -> None:
    deleted, details = Folder.objects.filter(pk=999_999).delete()

    assert deleted == 0
    assert details == {}


@pytest.mark.django_db
def test_validate_parent_allows_root_and_unsaved_current(auth_user: User) -> None:
    root = create_folder(auth_user, name="根")
    unsaved = Folder(owner=auth_user, name="新建", position=0)

    validate_folder_parent(None, current=root)
    validate_folder_parent(root)
    validate_folder_parent(root, current=unsaved)


@pytest.mark.django_db
def test_validate_parent_rejects_self(auth_user: User) -> None:
    folder = create_folder(auth_user)

    with pytest.raises(serializers.ValidationError) as excinfo:
        validate_folder_parent(folder, current=folder)

    assert excinfo.value.detail == [FOLDER_PARENT_SELF_MESSAGE]


@pytest.mark.django_db
def test_validate_parent_rejects_descendant(auth_user: User) -> None:
    root = create_folder(auth_user, name="根")
    child = create_folder(auth_user, name="子", parent=root)

    with pytest.raises(serializers.ValidationError) as excinfo:
        validate_folder_parent(child, current=root)

    assert excinfo.value.detail == [FOLDER_PARENT_DESCENDANT_MESSAGE]


@pytest.mark.django_db
def test_validate_parent_allows_unrelated_ancestor(auth_user: User) -> None:
    root = create_folder(auth_user, name="根")
    middle = create_folder(auth_user, name="中", parent=root)
    sibling = create_folder(auth_user, name="兄弟")
    other_root = create_folder(auth_user, name="另一个根")

    validate_folder_parent(middle, current=sibling)
    validate_folder_parent(other_root, current=sibling)


@pytest.mark.django_db
def test_validate_parent_tolerates_cycle_in_ancestors(auth_user: User) -> None:
    left = create_folder(auth_user, name="左")
    right = create_folder(auth_user, name="右", parent=left)
    # 构造祖先链上的异常环，校验应终止而不是死循环。
    Folder.objects.filter(pk=left.pk).update(parent_id=right.pk)
    right = Folder.objects.get(pk=right.pk)
    unrelated = create_folder(auth_user, name="无关")

    validate_folder_parent(right, current=unrelated)
