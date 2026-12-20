"""公开可见性服务测试：自身公开、祖先继承、私有、根目录与异常环兜底。"""

from __future__ import annotations

from typing import TYPE_CHECKING

import allure
import pytest
from django.contrib.auth.models import User

from notes.models.folder import Folder
from notes.models.note import Note
from notes.services.visibility import (
    is_folder_public,
    is_note_public,
    public_folder_paths,
    public_note_queryset,
    visible_note_ids_for,
    visible_shared_queryset,
)

if TYPE_CHECKING:
    from django.db.models import QuerySet

pytestmark = [
    allure.epic("笔记"),
    allure.feature("公开可见性"),
    allure.label("layer", "unit"),
    allure.severity(allure.severity_level.CRITICAL),
]


def create_folder(
    owner: User,
    *,
    name: str = "文件夹",
    parent: Folder | None = None,
    is_public: bool = False,
) -> Folder:
    """直接经 ORM 建一个文件夹。"""
    return Folder.objects.create(
        owner=owner,
        name=name,
        parent=parent,
        position=0,
        is_public=is_public,
    )


def create_note(
    owner: User,
    *,
    title: str = "笔记",
    folder: Folder | None = None,
    is_public: bool = False,
) -> Note:
    """直接经 ORM 建一条笔记。"""
    return Note.objects.create(
        owner=owner,
        title=title,
        content_md="# 内容",
        folder=folder,
        position=0,
        is_public=is_public,
    )


def create_user(username: str) -> User:
    """创建一名测试用户。"""
    return User.objects.create_user(username=username, password="pw")  # noqa: S106 - 测试专用口令


@pytest.mark.django_db
def test_is_folder_public_covers_self_ancestor_private_and_root(auth_user: User) -> None:
    private_root = create_folder(auth_user, name="私有根")
    public_root = create_folder(auth_user, name="公开根", is_public=True)
    public_child = create_folder(auth_user, name="公开子", parent=public_root)
    deep_child = create_folder(auth_user, name="深层子", parent=public_child)
    private_child = create_folder(auth_user, name="私有子", parent=private_root)

    assert is_folder_public(private_root) is False
    assert is_folder_public(public_root) is True
    assert is_folder_public(public_child) is True
    assert is_folder_public(deep_child) is True
    assert is_folder_public(private_child) is False


@pytest.mark.django_db
def test_is_folder_public_tolerates_cycle(auth_user: User) -> None:
    left = create_folder(auth_user, name="左")
    right = create_folder(auth_user, name="右", parent=left)
    # 直接改写外键绕过业务校验，构造数据库层的异常环来验证兜底。
    Folder.objects.filter(pk=left.pk).update(parent_id=right.pk)

    assert is_folder_public(Folder.objects.get(pk=right.pk)) is False


@pytest.mark.django_db
def test_is_note_public_covers_self_folder_inheritance_and_root(auth_user: User) -> None:
    public_note = create_note(auth_user, title="自身公开", is_public=True)
    root_note = create_note(auth_user, title="根目录私有")
    private_folder = create_folder(auth_user, name="私有目录")
    private_folder_note = create_note(auth_user, title="私有目录笔记", folder=private_folder)
    public_folder = create_folder(auth_user, name="公开目录", is_public=True)
    child = create_folder(auth_user, name="公开子目录", parent=public_folder)
    inherited_note = create_note(auth_user, title="继承公开", folder=child)

    assert is_note_public(public_note) is True
    assert is_note_public(root_note) is False
    assert is_note_public(private_folder_note) is False
    assert is_note_public(inherited_note) is True


@pytest.mark.django_db
def test_public_and_visible_shared_querysets_filter_correctly() -> None:
    owner = create_user("alice")
    viewer = create_user("bob")
    direct_public = create_note(owner, title="直接公开", is_public=True)
    public_folder = create_folder(owner, name="公开目录", is_public=True)
    child = create_folder(owner, name="子目录", parent=public_folder)
    inherited = create_note(owner, title="继承公开", folder=child)
    private_note = create_note(owner, title="私有")
    viewer_public = create_note(viewer, title="自己的公开", is_public=True)

    public_ids = set(public_note_queryset().values_list("pk", flat=True))
    assert public_ids == {direct_public.pk, inherited.pk, viewer_public.pk}

    shared: QuerySet[Note] = visible_shared_queryset(viewer)
    assert list(shared.values_list("pk", flat=True)) == sorted([direct_public.pk, inherited.pk])
    assert private_note.pk not in visible_note_ids_for(viewer)
    assert visible_note_ids_for(viewer) == sorted([direct_public.pk, inherited.pk])


@pytest.mark.django_db
def test_public_note_queryset_tolerates_folder_cycle() -> None:
    owner = create_user("carol")
    left = create_folder(owner, name="左")
    right = create_folder(owner, name="右", parent=left)
    create_note(owner, title="环内笔记", folder=right)
    Folder.objects.filter(pk=left.pk).update(parent_id=right.pk)

    assert list(public_note_queryset()) == []


@pytest.mark.django_db
def test_public_folder_paths_covers_root_public_inherited_private_and_missing() -> None:
    owner = create_user("dave")
    root_note = create_note(owner, title="根目录", is_public=True)
    public_root = create_folder(owner, name="公开根", is_public=True)
    child = create_folder(owner, name="子目录", parent=public_root)
    inherited_note = create_note(owner, title="继承公开", folder=child)
    private_folder = create_folder(owner, name="私有目录")
    private_path_note = create_note(
        owner,
        title="私有目录公开",
        folder=private_folder,
        is_public=True,
    )
    mysterious_note = Note(owner=owner, title="缺失文件夹", folder_id=999_999)

    paths = public_folder_paths(
        [root_note, inherited_note, private_path_note, mysterious_note],
    )

    assert paths[root_note.pk] == []
    assert paths[inherited_note.pk] == ["公开根", "子目录"]
    assert paths[private_path_note.pk] is None
    assert paths[mysterious_note.pk] is None
    assert public_folder_paths([]) == {}


@pytest.mark.django_db
def test_public_folder_paths_tolerates_folder_cycle() -> None:
    owner = create_user("erin")
    left = create_folder(owner, name="左", is_public=True)
    right = create_folder(owner, name="右", parent=left)
    cycle_note = create_note(owner, title="环内笔记", folder=right)
    Folder.objects.filter(pk=left.pk).update(parent_id=right.pk)

    assert public_folder_paths([cycle_note]) == {cycle_note.pk: None}
