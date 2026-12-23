"""样式模板就近覆盖解析与作用域绑定测试。

覆盖三级就近覆盖（笔记 > 最近祖先文件夹 > 用户全局 > 无）、同层多份样式按固定
顺序叠加、父链环兜底、跨用户隔离、条件唯一约束与绑定快照写入清理。
"""

from __future__ import annotations

from datetime import timedelta

import allure
import pytest
from django.contrib.auth.models import User
from django.db import IntegrityError, transaction
from django.utils import timezone

from notes.models.folder import Folder
from notes.models.note import Note
from notes.models.style import NoteStyle, NoteStyleBinding
from notes.services.style import (
    clear_scope_bindings,
    replace_scope_bindings,
    resolve_note_styles,
    scope_style_ids,
)
from plugins.models.plugin import SCOPE_TYPE_FOLDER, SCOPE_TYPE_NOTE, SCOPE_TYPE_USER

pytestmark = [
    allure.epic("笔记"),
    allure.feature("样式解析"),
    allure.label("layer", "unit"),
    allure.severity(allure.severity_level.NORMAL),
]


def create_style(owner: User, name: str, *, css: str = ".note{color:red}") -> NoteStyle:
    """建一份属于指定用户的样式模板。"""
    return NoteStyle.objects.create(owner=owner, name=name, css=css)


def bind(
    owner: User,
    style: NoteStyle,
    scope_type: str,
    *,
    scope_id: int | None = None,
) -> NoteStyleBinding:
    """写入一条指定作用域的样式绑定。"""
    return NoteStyleBinding.objects.create(
        owner=owner,
        style=style,
        scope_type=scope_type,
        scope_id=scope_id,
    )


def create_folder(owner: User, *, parent: Folder | None = None, name: str = "文件夹") -> Folder:
    """建一个文件夹，可指定上级。"""
    return Folder.objects.create(owner=owner, parent=parent, name=name, position=0)


def create_note(owner: User, *, folder: Folder | None = None, title: str = "笔记") -> Note:
    """建一条笔记，默认位于根目录。"""
    return Note.objects.create(
        owner=owner,
        folder=folder,
        title=title,
        content_md="# 内容",
        position=0,
    )


def create_other_user(username: str = "stranger") -> User:
    """创建另一名用户，用于验证跨用户隔离。"""
    return User.objects.create_user(username=username, password="pw")  # noqa: S106 - 测试专用口令


@pytest.mark.django_db
def test_resolve_returns_empty_when_no_binding_anywhere(auth_user: User) -> None:
    folder = create_folder(auth_user)
    note = create_note(auth_user, folder=folder)

    assert resolve_note_styles(auth_user, note) == []


@pytest.mark.django_db
def test_note_level_styles_override_folder_and_global_and_keep_fixed_order(
    auth_user: User,
) -> None:
    folder = create_folder(auth_user)
    note = create_note(auth_user, folder=folder)
    base = timezone.now()
    older = create_style(auth_user, "旧样式")
    newer = create_style(auth_user, "新样式")
    folder_style = create_style(auth_user, "文件夹样式")
    global_style = create_style(auth_user, "全局样式")
    # 固定更新时间，验证同层多份样式按「更新时间倒序 + 主键升序」稳定返回。
    NoteStyle.objects.filter(pk=older.pk).update(updated_at=base - timedelta(minutes=1))
    NoteStyle.objects.filter(pk=newer.pk).update(updated_at=base)
    bind(auth_user, older, SCOPE_TYPE_NOTE, scope_id=note.pk)
    bind(auth_user, newer, SCOPE_TYPE_NOTE, scope_id=note.pk)
    bind(auth_user, folder_style, SCOPE_TYPE_FOLDER, scope_id=folder.pk)
    bind(auth_user, global_style, SCOPE_TYPE_USER)

    resolved = resolve_note_styles(auth_user, note)

    assert [style.pk for style in resolved] == [newer.pk, older.pk]


@pytest.mark.django_db
def test_nearest_ancestor_folder_wins_with_multiple_styles(auth_user: User) -> None:
    root = create_folder(auth_user, name="根")
    child = create_folder(auth_user, parent=root, name="子")
    note = create_note(auth_user, folder=child)
    root_style = create_style(auth_user, "根样式")
    child_first = create_style(auth_user, "子样式一")
    child_second = create_style(auth_user, "子样式二")
    global_style = create_style(auth_user, "全局样式")
    bind(auth_user, root_style, SCOPE_TYPE_FOLDER, scope_id=root.pk)
    bind(auth_user, child_first, SCOPE_TYPE_FOLDER, scope_id=child.pk)
    bind(auth_user, child_second, SCOPE_TYPE_FOLDER, scope_id=child.pk)
    bind(auth_user, global_style, SCOPE_TYPE_USER)

    resolved = resolve_note_styles(auth_user, note)

    assert {style.pk for style in resolved} == {child_first.pk, child_second.pk}


@pytest.mark.django_db
def test_folder_without_binding_falls_to_farther_ancestor(auth_user: User) -> None:
    root = create_folder(auth_user, name="根")
    child = create_folder(auth_user, parent=root, name="子")
    note = create_note(auth_user, folder=child)
    root_style = create_style(auth_user, "根样式")
    bind(auth_user, root_style, SCOPE_TYPE_FOLDER, scope_id=root.pk)

    assert [style.pk for style in resolve_note_styles(auth_user, note)] == [root_style.pk]


@pytest.mark.django_db
def test_root_note_skips_folder_chain_and_uses_global(auth_user: User) -> None:
    note = create_note(auth_user)
    global_first = create_style(auth_user, "全局一")
    global_second = create_style(auth_user, "全局二")
    bind(auth_user, global_first, SCOPE_TYPE_USER)
    bind(auth_user, global_second, SCOPE_TYPE_USER)

    resolved = resolve_note_styles(auth_user, note)

    assert {style.pk for style in resolved} == {global_first.pk, global_second.pk}


@pytest.mark.django_db
def test_cyclic_folder_chain_terminates(auth_user: User) -> None:
    left = create_folder(auth_user, name="左")
    right = create_folder(auth_user, parent=left, name="右")
    # 直接改写外键绕过业务校验，构造异常环验证解析会终止。
    Folder.objects.filter(pk=left.pk).update(parent_id=right.pk)
    left = Folder.objects.get(pk=left.pk)
    note = create_note(auth_user, folder=left)
    right_style = create_style(auth_user, "右样式")
    bind(auth_user, right_style, SCOPE_TYPE_FOLDER, scope_id=right.pk)

    assert [style.pk for style in resolve_note_styles(auth_user, note)] == [right_style.pk]


@pytest.mark.django_db
def test_other_users_binding_does_not_leak(auth_user: User) -> None:
    other = create_other_user()
    note = create_note(auth_user)
    other_style = create_style(other, "他人样式")
    bind(other, other_style, SCOPE_TYPE_NOTE, scope_id=note.pk)
    bind(other, other_style, SCOPE_TYPE_USER)

    assert resolve_note_styles(auth_user, note) == []


@pytest.mark.django_db
def test_binding_allows_multiple_styles_but_rejects_duplicate_per_scope(auth_user: User) -> None:
    note = create_note(auth_user)
    first = create_style(auth_user, "样式一")
    second = create_style(auth_user, "样式二")
    bind(auth_user, first, SCOPE_TYPE_NOTE, scope_id=note.pk)
    bind(auth_user, second, SCOPE_TYPE_NOTE, scope_id=note.pk)

    with pytest.raises(IntegrityError), transaction.atomic():
        bind(auth_user, first, SCOPE_TYPE_NOTE, scope_id=note.pk)

    bind(auth_user, first, SCOPE_TYPE_USER)
    with pytest.raises(IntegrityError), transaction.atomic():
        bind(auth_user, first, SCOPE_TYPE_USER)


@pytest.mark.django_db
def test_deleting_style_cascades_bindings(auth_user: User) -> None:
    note = create_note(auth_user)
    style = create_style(auth_user, "待删样式")
    bind(auth_user, style, SCOPE_TYPE_NOTE, scope_id=note.pk)
    bind(auth_user, style, SCOPE_TYPE_USER)

    style.delete()

    assert NoteStyleBinding.objects.filter(style_id=style.pk).count() == 0


@pytest.mark.django_db
def test_model_str_representations(auth_user: User) -> None:
    style = create_style(auth_user, "样式")
    binding = bind(auth_user, style, SCOPE_TYPE_USER)

    assert str(style) == "样式"
    assert str(binding) == f"{style.pk}@{SCOPE_TYPE_USER}"


@pytest.mark.django_db
def test_replace_scope_ids_and_clear_bindings(auth_user: User) -> None:
    note = create_note(auth_user)
    first = create_style(auth_user, "样式一")
    second = create_style(auth_user, "样式二")

    replace_scope_bindings(auth_user.pk, SCOPE_TYPE_NOTE, note.pk, [first.pk, second.pk])
    assert set(scope_style_ids(auth_user.pk, SCOPE_TYPE_NOTE, note.pk)) == {
        first.pk,
        second.pk,
    }

    replace_scope_bindings(auth_user.pk, SCOPE_TYPE_NOTE, note.pk, [second.pk])
    assert scope_style_ids(auth_user.pk, SCOPE_TYPE_NOTE, note.pk) == [second.pk]

    clear_scope_bindings(SCOPE_TYPE_NOTE, [note.pk])
    assert scope_style_ids(auth_user.pk, SCOPE_TYPE_NOTE, note.pk) == []
