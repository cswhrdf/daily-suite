"""样式模板接口与笔记/文件夹样式绑定接口测试。

覆盖样式模板 CRUD、名称唯一、全局绑定多选切换、笔记与文件夹 ``style_ids``
快照覆盖与越权校验、详情 ``resolved_styles`` 解析、共享详情 CSS 输出，以及
删除笔记/文件夹时的绑定清理。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, cast

import allure
import pytest
from django.contrib.auth.models import User
from django.urls import reverse
from rest_framework.test import APIClient

from notes.models.folder import Folder
from notes.models.note import Note
from notes.models.style import NoteStyle, NoteStyleBinding
from plugins.models.plugin import SCOPE_TYPE_FOLDER, SCOPE_TYPE_NOTE, SCOPE_TYPE_USER

if TYPE_CHECKING:
    from rest_framework.response import Response

pytestmark = [
    allure.epic("笔记"),
    allure.feature("样式接口"),
    allure.label("layer", "integration"),
    allure.severity(allure.severity_level.CRITICAL),
]

# 样式模板接口的完整字段集合。
STYLE_FIELDS = {"id", "name", "css", "is_global", "updated_at"}
STYLE_IDS_DUPLICATE_ERROR = "style_ids 不能包含重复的样式 ID。"
STYLE_IDS_NOT_OWNED_ERROR = "style_ids 中存在不存在或不属于当前用户的样式。"
STYLE_NAME_DUPLICATE_ERROR = "已存在同名样式。"


def create_style(
    owner: User,
    name: str = "样式",
    *,
    css: str = ".note{color:red}",
) -> NoteStyle:
    """直接经 ORM 建一份样式模板。"""
    return NoteStyle.objects.create(owner=owner, name=name, css=css)


def create_folder(owner: User, *, name: str = "文件夹") -> Folder:
    """直接经 ORM 建一个根级文件夹。"""
    return Folder.objects.create(owner=owner, name=name, position=0)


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
        folder=folder,
        title=title,
        content_md="# 内容",
        position=0,
        is_public=is_public,
    )


def create_other_user(username: str = "stranger") -> User:
    """创建另一名用户，用于验证跨用户隔离。"""
    return User.objects.create_user(username=username, password="pw")  # noqa: S106 - 测试专用口令


def style_ids_of(response: Response) -> list[int]:
    """提取响应体里的 ``style_ids`` 字段。"""
    return cast("list[int]", response.data["style_ids"])


@pytest.mark.django_db
def test_note_styles_require_authentication() -> None:
    response = APIClient().get(reverse("note-style-list"))

    assert response.status_code == 401


@pytest.mark.django_db
def test_list_only_returns_own_styles_with_contract_fields(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    owned = create_style(auth_user, "我的样式")
    create_style(create_other_user(), "他人样式")

    response = auth_client.get(reverse("note-style-list"))

    assert response.status_code == 200
    body = response.json()
    assert len(body) == 1
    assert set(body[0]) == STYLE_FIELDS
    assert body[0]["id"] == owned.pk
    assert body[0]["is_global"] is False


@pytest.mark.django_db
def test_create_style_and_reject_duplicate_or_blank_name(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    created = auth_client.post(
        reverse("note-style-list"),
        {"name": "论文排版", "css": ".paper{font-size:14px}"},
        format="json",
    )

    assert created.status_code == 201
    assert set(created.json()) == STYLE_FIELDS
    assert created.json()["name"] == "论文排版"
    assert created.json()["is_global"] is False
    assert NoteStyle.objects.filter(owner=auth_user, name="论文排版").exists()

    duplicate = auth_client.post(reverse("note-style-list"), {"name": "论文排版"}, format="json")
    assert duplicate.status_code == 400
    assert duplicate.json() == {"name": [STYLE_NAME_DUPLICATE_ERROR]}

    blank = auth_client.post(reverse("note-style-list"), {"name": ""}, format="json")
    assert blank.status_code == 400
    assert "name" in blank.json()


@pytest.mark.django_db
def test_same_style_name_allowed_across_users(auth_client: APIClient) -> None:
    create_style(create_other_user(), "同名")

    response = auth_client.post(reverse("note-style-list"), {"name": "同名"}, format="json")

    assert response.status_code == 201


@pytest.mark.django_db
def test_partial_update_style_name_and_css(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    style = create_style(auth_user, "旧名")
    other = create_style(auth_user, "占用名")

    renamed = auth_client.patch(
        reverse("note-style-detail", args=[style.pk]),
        {"name": "新名", "css": ".x{color:blue}"},
        format="json",
    )
    assert renamed.status_code == 200
    assert renamed.json()["name"] == "新名"
    assert renamed.json()["css"] == ".x{color:blue}"

    # 同名保存自身不冲突，改成他人已用名才冲突。
    same_name = auth_client.patch(
        reverse("note-style-detail", args=[style.pk]),
        {"name": "新名"},
        format="json",
    )
    assert same_name.status_code == 200

    conflict = auth_client.patch(
        reverse("note-style-detail", args=[style.pk]),
        {"name": other.name},
        format="json",
    )
    assert conflict.status_code == 400
    assert conflict.json() == {"name": [STYLE_NAME_DUPLICATE_ERROR]}


@pytest.mark.django_db
def test_style_detail_isolated_across_users(auth_client: APIClient) -> None:
    other_style = create_style(create_other_user(), "他人样式")

    assert auth_client.get(reverse("note-style-detail", args=[other_style.pk])).status_code == 404
    assert (
        auth_client.patch(
            reverse("note-style-detail", args=[other_style.pk]),
            {"name": "篡改"},
            format="json",
        ).status_code
        == 404
    )
    assert (
        auth_client.delete(reverse("note-style-detail", args=[other_style.pk])).status_code == 404
    )
    assert (
        auth_client.post(
            reverse("note-style-global-bind", args=[other_style.pk]),
            {"bound": True},
            format="json",
        ).status_code
        == 404
    )


@pytest.mark.django_db
def test_delete_style_cleans_bindings(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    style = create_style(auth_user, "待删")
    note = create_note(auth_user)
    NoteStyleBinding.objects.create(
        owner=auth_user,
        style=style,
        scope_type=SCOPE_TYPE_NOTE,
        scope_id=note.pk,
    )

    response = auth_client.delete(reverse("note-style-detail", args=[style.pk]))

    assert response.status_code == 204
    assert not NoteStyle.objects.filter(pk=style.pk).exists()
    assert NoteStyleBinding.objects.filter(style_id=style.pk).count() == 0


@pytest.mark.django_db
def test_global_bind_toggles_multiple_styles_independently(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    first = create_style(auth_user, "样式一")
    second = create_style(auth_user, "样式二")

    bound_first = auth_client.post(
        reverse("note-style-global-bind", args=[first.pk]),
        {"bound": True},
        format="json",
    )
    assert bound_first.status_code == 200
    assert bound_first.json()["is_global"] is True

    # 重复绑定幂等，不会产生第二条记录。
    again = auth_client.post(
        reverse("note-style-global-bind", args=[first.pk]),
        {"bound": True},
        format="json",
    )
    assert again.status_code == 200
    assert (
        NoteStyleBinding.objects.filter(
            owner=auth_user,
            style=first,
            scope_type=SCOPE_TYPE_USER,
            scope_id=None,
        ).count()
        == 1
    )

    # 多选语义：第二份样式可以同时全局绑定，互不影响。
    bound_second = auth_client.post(
        reverse("note-style-global-bind", args=[second.pk]),
        {"bound": True},
        format="json",
    )
    assert bound_second.status_code == 200
    listed = auth_client.get(reverse("note-style-list")).json()
    assert {item["id"]: item["is_global"] for item in listed} == {
        first.pk: True,
        second.pk: True,
    }

    unbound_first = auth_client.post(
        reverse("note-style-global-bind", args=[first.pk]),
        {"bound": False},
        format="json",
    )
    assert unbound_first.status_code == 200
    assert unbound_first.json()["is_global"] is False
    listed_after = auth_client.get(reverse("note-style-list")).json()
    assert {item["id"]: item["is_global"] for item in listed_after} == {
        first.pk: False,
        second.pk: True,
    }

    # 未绑定时解绑幂等。
    unbound_again = auth_client.post(
        reverse("note-style-global-bind", args=[first.pk]),
        {"bound": False},
        format="json",
    )
    assert unbound_again.status_code == 200


@pytest.mark.django_db
def test_global_bind_requires_bound_field(auth_client: APIClient, auth_user: User) -> None:
    style = create_style(auth_user, "样式")

    response = auth_client.post(
        reverse("note-style-global-bind", args=[style.pk]),
        {},
        format="json",
    )

    assert response.status_code == 400
    assert "bound" in response.json()


@pytest.mark.django_db
def test_note_style_ids_snapshot_patch_and_clear(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    first = create_style(auth_user, "样式一")
    second = create_style(auth_user, "样式二")
    note = create_note(auth_user)
    url = reverse("note-detail", args=[note.pk])

    patched = auth_client.patch(url, {"style_ids": [first.pk, second.pk]}, format="json")
    assert patched.status_code == 200
    assert set(style_ids_of(patched)) == {first.pk, second.pk}

    detail = auth_client.get(url)
    assert detail.status_code == 200
    assert set(detail.json()["style_ids"]) == {first.pk, second.pk}
    assert {item["id"] for item in detail.json()["resolved_styles"]} == {first.pk, second.pk}

    # 未传 style_ids 时保持原绑定。
    title_only = auth_client.patch(url, {"title": "改标题"}, format="json")
    assert title_only.status_code == 200
    assert set(style_ids_of(title_only)) == {first.pk, second.pk}

    cleared = auth_client.patch(url, {"style_ids": []}, format="json")
    assert cleared.status_code == 200
    assert style_ids_of(cleared) == []
    assert auth_client.get(url).json()["resolved_styles"] == []


@pytest.mark.django_db
def test_note_style_ids_validation_errors(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    owned = create_style(auth_user, "样式")
    foreign = create_style(create_other_user(), "他人样式")
    note = create_note(auth_user)
    url = reverse("note-detail", args=[note.pk])

    duplicate = auth_client.patch(url, {"style_ids": [owned.pk, owned.pk]}, format="json")
    assert duplicate.status_code == 400
    assert duplicate.json() == {"style_ids": [STYLE_IDS_DUPLICATE_ERROR]}

    foreign_response = auth_client.patch(url, {"style_ids": [foreign.pk]}, format="json")
    assert foreign_response.status_code == 400
    assert foreign_response.json() == {"style_ids": [STYLE_IDS_NOT_OWNED_ERROR]}

    missing = auth_client.patch(url, {"style_ids": [999999]}, format="json")
    assert missing.status_code == 400
    assert missing.json() == {"style_ids": [STYLE_IDS_NOT_OWNED_ERROR]}

    not_list = auth_client.patch(url, {"style_ids": "1"}, format="json")
    assert not_list.status_code == 400
    assert "style_ids" in not_list.json()


@pytest.mark.django_db
def test_create_note_and_folder_with_style_ids(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    style = create_style(auth_user, "样式")

    note_response = auth_client.post(
        reverse("note-list"),
        {"title": "新笔记", "style_ids": [style.pk]},
        format="json",
    )
    assert note_response.status_code == 201
    assert style_ids_of(note_response) == [style.pk]

    folder_response = auth_client.post(
        reverse("folder-list"),
        {"name": "新文件夹", "style_ids": [style.pk]},
        format="json",
    )
    assert folder_response.status_code == 201
    assert style_ids_of(folder_response) == [style.pk]


@pytest.mark.django_db
def test_folder_style_ids_patch_and_readback(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    first = create_style(auth_user, "样式一")
    second = create_style(auth_user, "样式二")
    folder = create_folder(auth_user)
    url = reverse("folder-detail", args=[folder.pk])

    patched = auth_client.patch(url, {"style_ids": [first.pk, second.pk]}, format="json")
    assert patched.status_code == 200
    assert set(style_ids_of(patched)) == {first.pk, second.pk}
    assert set(auth_client.get(url).json()["style_ids"]) == {first.pk, second.pk}

    cleared = auth_client.patch(url, {"style_ids": []}, format="json")
    assert cleared.status_code == 200
    assert style_ids_of(cleared) == []


@pytest.mark.django_db
def test_note_detail_resolved_styles_follow_nearest_layer(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    folder_style = create_style(auth_user, "文件夹样式")
    global_style = create_style(auth_user, "全局样式")
    note_style = create_style(auth_user, "笔记样式")
    folder = create_folder(auth_user)
    note = create_note(auth_user, folder=folder)
    NoteStyleBinding.objects.create(
        owner=auth_user,
        style=folder_style,
        scope_type=SCOPE_TYPE_FOLDER,
        scope_id=folder.pk,
    )
    NoteStyleBinding.objects.create(
        owner=auth_user,
        style=global_style,
        scope_type=SCOPE_TYPE_USER,
        scope_id=None,
    )
    url = reverse("note-detail", args=[note.pk])

    folder_resolved = auth_client.get(url).json()["resolved_styles"]
    assert [item["id"] for item in folder_resolved] == [folder_style.pk]
    assert set(folder_resolved[0]) == STYLE_FIELDS

    auth_client.patch(url, {"style_ids": [note_style.pk]}, format="json")
    note_resolved = auth_client.get(url).json()["resolved_styles"]
    assert [item["id"] for item in note_resolved] == [note_style.pk]

    # 清空笔记绑定后回退到文件夹层。
    auth_client.patch(url, {"style_ids": []}, format="json")
    assert [item["id"] for item in auth_client.get(url).json()["resolved_styles"]] == [
        folder_style.pk,
    ]


@pytest.mark.django_db
def test_note_update_with_expected_version_applies_style_ids(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    style = create_style(auth_user, "样式")
    note = create_note(auth_user)

    response = auth_client.patch(
        reverse("note-detail", args=[note.pk]),
        {"title": "带版本", "expected_version": 0, "style_ids": [style.pk]},
        format="json",
    )

    assert response.status_code == 200
    body = response.json()
    assert body["version"] == 1
    assert style_ids_of(response) == [style.pk]


@pytest.mark.django_db
def test_shared_detail_returns_author_style_css_only(
    auth_client: APIClient,
) -> None:
    author = create_other_user("author")
    style = create_style(author, "作者样式", css=".shared{color:green}")
    NoteStyleBinding.objects.create(
        owner=author,
        style=style,
        scope_type=SCOPE_TYPE_USER,
        scope_id=None,
    )
    note = create_note(author, title="公开详情", is_public=True)

    response = auth_client.get(reverse("shared-note-detail", args=[note.pk]))

    assert response.status_code == 200
    assert response.json()["resolved_styles"] == [".shared{color:green}"]


@pytest.mark.django_db
def test_deleting_note_cleans_note_scope_bindings(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    style = create_style(auth_user, "样式")
    note = create_note(auth_user)
    NoteStyleBinding.objects.create(
        owner=auth_user,
        style=style,
        scope_type=SCOPE_TYPE_NOTE,
        scope_id=note.pk,
    )

    response = auth_client.delete(reverse("note-detail", args=[note.pk]))

    assert response.status_code == 204
    assert not NoteStyleBinding.objects.filter(
        scope_type=SCOPE_TYPE_NOTE,
        scope_id=note.pk,
    ).exists()
    # 样式模板本身不随笔记删除，仍可在其它作用域复用。
    assert NoteStyle.objects.filter(pk=style.pk).exists()


@pytest.mark.django_db
def test_deleting_folder_cleans_folder_scope_bindings(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    style = create_style(auth_user, "样式")
    folder = create_folder(auth_user)
    NoteStyleBinding.objects.create(
        owner=auth_user,
        style=style,
        scope_type=SCOPE_TYPE_FOLDER,
        scope_id=folder.pk,
    )

    response = auth_client.delete(reverse("folder-detail", args=[folder.pk]))

    assert response.status_code == 204
    assert not NoteStyleBinding.objects.filter(
        scope_type=SCOPE_TYPE_FOLDER,
        scope_id=folder.pk,
    ).exists()
