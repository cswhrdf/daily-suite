"""笔记模型测试：默认值、Meta 排序与 ``__str__`` 兜底。"""

from __future__ import annotations

from typing import TYPE_CHECKING

import allure
import pytest
from freezegun import freeze_time

from toolkit.models.note import NOTE_UNTITLED, Note

if TYPE_CHECKING:
    from django.contrib.auth.models import User

pytestmark = [
    allure.epic("笔记"),
    allure.feature("模型"),
    allure.label("layer", "unit"),
    allure.severity(allure.severity_level.NORMAL),
]


def create_note(
    owner: User,
    *,
    title: str = "周报",
    content_md: str = "# 标题",
) -> Note:
    """直接经 ORM 建一条笔记，供需要预置数据的用例复用。"""
    return Note.objects.create(owner=owner, title=title, content_md=content_md)


@pytest.mark.django_db
def test_str_returns_title(auth_user: User) -> None:
    note = create_note(auth_user, title="周报")

    assert str(note) == "周报"


@pytest.mark.django_db
def test_str_falls_back_when_title_blank(auth_user: User) -> None:
    note = create_note(auth_user, title="")

    assert str(note) == NOTE_UNTITLED


@pytest.mark.django_db
def test_defaults(auth_user: User) -> None:
    note = create_note(auth_user)

    assert note.content_text == ""
    assert note.folder is None
    assert note.owner == auth_user


def test_meta_orders_by_updated_at_desc() -> None:
    assert list(Note._meta.ordering or ()) == ["-updated_at"]  # noqa: SLF001 - 断言模型声明的默认排序


@pytest.mark.django_db
def test_list_is_sorted_by_updated_at_desc(auth_user: User) -> None:
    with freeze_time("2026-01-01T10:00:00Z"):
        older = create_note(auth_user, title="旧笔记")
    with freeze_time("2026-01-02T10:00:00Z"):
        newer = create_note(auth_user, title="新笔记")

    assert list(Note.objects.all()) == [newer, older]
