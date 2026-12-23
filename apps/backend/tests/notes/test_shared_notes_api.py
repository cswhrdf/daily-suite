"""共享笔记接口测试：只读列表/详情、过滤、作者插件解析与复制动作。"""

from __future__ import annotations

from typing import TYPE_CHECKING

import allure
import pytest
from django.contrib.auth.models import User
from django.urls import reverse
from rest_framework.test import APIClient

from notes.models.folder import Folder
from notes.models.note import Note
from notes.models.style import NoteStyle
from notes.services.style import replace_scope_bindings
from plugins.models.plugin import (
    PLUGIN_CONFIG_STATE_DISABLED,
    PLUGIN_CONFIG_STATE_ENABLED,
    SCOPE_TYPE_NOTE,
    SCOPE_TYPE_USER,
    PluginConfig,
    PluginDefinition,
)

if TYPE_CHECKING:
    from rest_framework.response import Response

pytestmark = [
    allure.epic("笔记"),
    allure.feature("共享笔记接口"),
    allure.label("layer", "integration"),
    allure.severity(allure.severity_level.CRITICAL),
]

SHARED_LIST_FIELDS = {"id", "title", "content_text", "author", "updated_at", "is_public"}
FOREIGN_FOLDER_ERROR = "只能把笔记放到当前用户自己的文件夹下。"
FOLDER_NOT_FOUND_ERROR = "文件夹不存在。"


def create_owner(username: str = "alice") -> User:
    """创建公开笔记的作者。"""
    return User.objects.create_user(username=username, password="pw")  # noqa: S106 - 测试专用口令


def create_folder(
    owner: User,
    *,
    name: str = "文件夹",
    parent: Folder | None = None,
    is_public: bool = False,
    position: int = 0,
) -> Folder:
    """直接经 ORM 建一个文件夹。"""
    return Folder.objects.create(
        owner=owner,
        name=name,
        parent=parent,
        position=position,
        is_public=is_public,
    )


def create_note(  # noqa: PLR0913 - 测试辅助集中提供可选字段
    owner: User,
    *,
    title: str = "公开笔记",
    content_md: str = "# 正文",
    content_text: str = "",
    folder: Folder | None = None,
    is_public: bool = False,
    position: int = 0,
) -> Note:
    """直接经 ORM 建一条笔记。"""
    return Note.objects.create(
        owner=owner,
        title=title,
        content_md=content_md,
        content_text=content_text,
        folder=folder,
        position=position,
        is_public=is_public,
    )


def ids_of(response: Response) -> list[int]:
    """从分页响应中提取主键列表。"""
    return [int(item["id"]) for item in response.data["results"]]


@pytest.mark.django_db
def test_shared_list_requires_authentication() -> None:
    response = APIClient().get(reverse("shared-note-list"))

    assert response.status_code == 401


@pytest.mark.django_db
def test_shared_list_returns_visible_public_notes_with_lightweight_fields(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    owner = create_owner()
    direct = create_note(owner, title="直接公开", content_text="检索内容", is_public=True)
    public_folder = create_folder(owner, name="公开目录", is_public=True)
    child = create_folder(owner, name="子目录", parent=public_folder)
    inherited = create_note(owner, title="继承公开", folder=child)
    create_note(owner, title="私有笔记")
    own_public = create_note(auth_user, title="自己的公开", is_public=True)
    create_note(auth_user, title="自己的私有")

    response = auth_client.get(reverse("shared-note-list"))

    assert response.status_code == 200
    assert response.data["count"] == 3
    assert ids_of(response) == sorted([direct.pk, inherited.pk, own_public.pk])
    first = response.data["results"][0]
    assert set(first) == SHARED_LIST_FIELDS
    assert first["author"] == {"id": owner.pk, "username": "alice"}
    assert first["is_public"] is True
    assert first["content_text"] == "检索内容"
    own_row = next(item for item in response.data["results"] if item["id"] == own_public.pk)
    assert own_row["author"] == {"id": auth_user.pk, "username": auth_user.username}


@pytest.mark.django_db
def test_shared_list_filters_by_author_title_and_search(
    auth_client: APIClient,
    auth_user: User,  # noqa: ARG001 - 依赖夹具创建并认证当前用户
) -> None:
    alice = create_owner("alice")
    carol = create_owner("carol")
    alice_note = create_note(
        alice,
        title="项目A",
        content_text="周报内容",
        is_public=True,
    )
    carol_note = create_note(carol, title="项目B", content_text="预算", is_public=True)

    by_author = auth_client.get(reverse("shared-note-list"), {"author": "alice"})
    by_title = auth_client.get(reverse("shared-note-list"), {"title": "项目"})
    by_content = auth_client.get(reverse("shared-note-list"), {"search": "周报内容"})
    no_match = auth_client.get(reverse("shared-note-list"), {"search": "不存在"})

    assert ids_of(by_author) == [alice_note.pk]
    assert ids_of(by_title) == sorted([alice_note.pk, carol_note.pk])
    assert ids_of(by_content) == [alice_note.pk]
    assert ids_of(no_match) == []


@pytest.mark.django_db
def test_shared_index_requires_authentication() -> None:
    response = APIClient().get(reverse("shared-note-index"))

    assert response.status_code == 401


@pytest.mark.django_db
def test_shared_index_returns_visible_public_titles_only(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    owner = create_owner()
    direct = create_note(owner, title="直接公开", is_public=True)
    public_folder = create_folder(owner, name="公开目录", is_public=True)
    child = create_folder(owner, name="子目录", parent=public_folder)
    inherited = create_note(owner, title="继承公开", folder=child)
    create_note(owner, title="私有")
    create_note(auth_user, title="自己的公开", is_public=True)

    response = auth_client.get(reverse("shared-note-index"))

    assert response.status_code == 200
    assert response.json() == [
        {"id": direct.pk, "title": "直接公开", "username": "alice"},
        {"id": inherited.pk, "title": "继承公开", "username": "alice"},
    ]


@pytest.mark.django_db
def test_shared_folders_requires_authentication() -> None:
    response = APIClient().get(reverse("shared-note-folders"))

    assert response.status_code == 401


@pytest.mark.django_db
def test_shared_folders_returns_public_folder_paths_only(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    owner = create_owner()
    public_folder = create_folder(owner, name="公开目录", is_public=True)
    child = create_folder(owner, name="子目录", parent=public_folder)
    inherited = create_note(owner, title="继承公开", folder=child)
    root_note = create_note(owner, title="根公开", is_public=True)
    private_folder = create_folder(owner, name="私有目录")
    private_path_note = create_note(
        owner,
        title="私有目录公开",
        folder=private_folder,
        is_public=True,
    )
    create_note(owner, title="完全私有", folder=private_folder)
    own_public = create_note(auth_user, title="自己的公开", is_public=True)

    response = auth_client.get(reverse("shared-note-folders"))

    assert response.status_code == 200
    body = response.json()
    assert [item["id"] for item in body] == sorted(
        [inherited.pk, root_note.pk, private_path_note.pk]
    )
    by_id = {item["id"]: item for item in body}
    assert by_id[inherited.pk] == {
        "id": inherited.pk,
        "title": "继承公开",
        "username": owner.username,
        "folder_path": ["公开目录", "子目录"],
    }
    assert by_id[root_note.pk]["folder_path"] == []
    assert by_id[private_path_note.pk]["folder_path"] is None
    assert own_public.pk not in by_id


@pytest.mark.django_db
def test_shared_detail_uses_author_plugin_config_and_hides_private_fields(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    owner = create_owner()
    PluginDefinition.objects.create(key="toc", name="目录", default_enabled=False)
    PluginConfig.objects.create(
        owner=owner,
        plugin_key="toc",
        scope_type=SCOPE_TYPE_USER,
        state=PLUGIN_CONFIG_STATE_ENABLED,
    )
    PluginConfig.objects.create(
        owner=auth_user,
        plugin_key="toc",
        scope_type=SCOPE_TYPE_USER,
        state=PLUGIN_CONFIG_STATE_DISABLED,
    )
    note = create_note(owner, title="公开详情", content_md="# 正文\n\n段落", is_public=True)

    response = auth_client.get(reverse("shared-note-detail", args=[note.pk]))

    assert response.status_code == 200
    body = response.json()
    assert set(body) == SHARED_LIST_FIELDS | {"content_md", "resolved_plugins", "resolved_styles"}
    assert body["content_md"] == "# 正文\n\n段落"
    assert body["resolved_plugins"] == {"toc": True}
    assert "folder_id" not in body
    assert "position" not in body


@pytest.mark.django_db
def test_shared_detail_allows_owner_to_read_own_private_note(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    own = create_note(auth_user, title="自己的私有笔记")

    response = auth_client.get(reverse("shared-note-detail", args=[own.pk]))

    assert response.status_code == 200
    assert response.json()["title"] == "自己的私有笔记"


@pytest.mark.django_db
def test_shared_detail_returns_404_for_private_or_missing_note(
    auth_client: APIClient,
    auth_user: User,  # noqa: ARG001 - 依赖夹具创建并认证当前用户
) -> None:
    owner = create_owner()
    private = create_note(owner, title="私有")

    assert auth_client.get(reverse("shared-note-detail", args=[private.pk])).status_code == 404
    assert auth_client.get(reverse("shared-note-detail", args=[999_999])).status_code == 404


@pytest.mark.django_db
def test_copy_creates_own_note_with_recomputed_text_and_position(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    owner = create_owner()
    public_folder = create_folder(owner, name="公开目录", is_public=True)
    source = create_note(
        owner,
        title="原始标题",
        content_md="# 原始\n\n引用 [[@alice/其他]]",
        folder=public_folder,
        is_public=False,
    )
    target = create_folder(auth_user, name="我的文件夹")
    create_note(auth_user, title="已有零", folder=target, position=0)
    create_note(auth_user, title="已有一", folder=target, position=1)

    response = auth_client.post(
        reverse("shared-note-copy", args=[source.pk]),
        {"folder_id": target.pk},
        format="json",
    )

    assert response.status_code == 201
    body = response.json()
    assert body["title"] == "原始标题 副本"
    assert body["content_md"] == source.content_md
    assert "原始" in body["content_text"]
    assert body["folder_id"] == target.pk
    assert body["position"] == 2
    assert body["is_public"] is False
    created = Note.objects.get(pk=body["id"])
    assert created.owner == auth_user
    assert created.content_text == body["content_text"]


@pytest.mark.django_db
def test_copy_without_folder_lands_in_root(
    auth_client: APIClient,
    auth_user: User,  # noqa: ARG001 - 依赖夹具创建并认证当前用户
) -> None:
    owner = create_owner()
    source = create_note(owner, title="根目录复制", is_public=True)

    response = auth_client.post(
        reverse("shared-note-copy", args=[source.pk]),
        {"folder_id": None},
        format="json",
    )

    assert response.status_code == 201
    assert response.json()["folder_id"] is None
    assert response.json()["position"] == 0


@pytest.mark.django_db
def test_copy_truncates_long_title(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    owner = create_owner()
    source = create_note(owner, title="长" * 200, is_public=True)

    response = auth_client.post(
        reverse("shared-note-copy", args=[source.pk]),
        {},
        format="json",
    )

    assert response.status_code == 201
    copied_title = response.json()["title"]
    assert len(copied_title) == 200
    assert copied_title.endswith(" 副本")
    assert Note.objects.filter(owner=auth_user, title=copied_title).exists()


@pytest.mark.django_db
def test_copy_rejects_other_users_folder(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    owner = create_owner()
    source = create_note(owner, title="公开", is_public=True)
    foreign = create_folder(owner, name="他人文件夹")

    response = auth_client.post(
        reverse("shared-note-copy", args=[source.pk]),
        {"folder_id": foreign.pk},
        format="json",
    )

    assert response.status_code == 400
    assert response.json() == {"folder_id": [FOREIGN_FOLDER_ERROR]}
    assert not Note.objects.filter(owner=auth_user).exists()


@pytest.mark.django_db
def test_copy_rejects_unknown_folder(
    auth_client: APIClient,
    auth_user: User,  # noqa: ARG001 - 依赖夹具创建并认证当前用户
) -> None:
    owner = create_owner()
    source = create_note(owner, title="公开", is_public=True)

    response = auth_client.post(
        reverse("shared-note-copy", args=[source.pk]),
        {"folder_id": 999_999},
        format="json",
    )

    assert response.status_code == 400
    assert response.json() == {"folder_id": [FOLDER_NOT_FOUND_ERROR]}


@pytest.mark.django_db
def test_copy_rejects_private_and_own_notes(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    owner = create_owner()
    foreign_private = create_note(owner, title="他人私有")
    own_private = create_note(auth_user, title="自己私有")
    own_public = create_note(auth_user, title="自己公开", is_public=True)

    foreign_response = auth_client.post(
        reverse("shared-note-copy", args=[foreign_private.pk]),
        {},
        format="json",
    )
    own_private_response = auth_client.post(
        reverse("shared-note-copy", args=[own_private.pk]),
        {},
        format="json",
    )
    own_public_response = auth_client.post(
        reverse("shared-note-copy", args=[own_public.pk]),
        {},
        format="json",
    )

    assert foreign_response.status_code == 404
    assert own_private_response.status_code == 404
    assert own_public_response.status_code == 404
    assert auth_user.notes.count() == 2


@pytest.mark.django_db
def test_copy_requires_authentication() -> None:
    owner = create_owner()
    source = create_note(owner, title="公开", is_public=True)

    response = APIClient().post(reverse("shared-note-copy", args=[source.pk]), {}, format="json")

    assert response.status_code == 401


@pytest.mark.django_db
def test_copy_injects_author_resolved_styles_into_content(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    owner = create_owner()
    note_style = NoteStyle.objects.create(owner=owner, name="笔记排版", css=".note{color:red}")
    blank_style = NoteStyle.objects.create(owner=owner, name="空样式", css="   ")
    global_style = NoteStyle.objects.create(owner=owner, name="全局排版", css=".all{color:green}")
    public_folder = create_folder(owner, name="公开目录", is_public=True)
    source = create_note(
        owner,
        title="带样式",
        content_md="# 正文\n\n段落",
        folder=public_folder,
    )
    replace_scope_bindings(owner.pk, SCOPE_TYPE_USER, None, [global_style.pk])
    replace_scope_bindings(owner.pk, SCOPE_TYPE_NOTE, source.pk, [blank_style.pk, note_style.pk])
    existing_style = NoteStyle.objects.create(
        owner=auth_user,
        name="我的样式",
        css=".mine{color:black}",
    )

    response = auth_client.post(reverse("shared-note-copy", args=[source.pk]), {}, format="json")

    assert response.status_code == 201
    body = response.json()
    assert body["content_md"] == "# 正文\n\n段落\n\n<style>\n.note{color:red}\n</style>"
    assert body["style_ids"] == []
    assert "color:red" not in body["content_text"]
    assert list(NoteStyle.objects.filter(owner=auth_user).values_list("pk", flat=True)) == [
        existing_style.pk,
    ]
    detail = auth_client.get(reverse("note-detail", args=[body["id"]]))
    assert detail.status_code == 200
    assert detail.json()["resolved_styles"] == []


@pytest.mark.django_db
def test_copy_style_into_empty_content_writes_style_block_only(
    auth_client: APIClient,
    auth_user: User,  # noqa: ARG001 - 依赖夹具创建并认证当前用户
) -> None:
    owner = create_owner()
    style = NoteStyle.objects.create(owner=owner, name="空正文样式", css=".empty{color:gray}")
    source = create_note(owner, title="空正文", content_md="", is_public=True)
    replace_scope_bindings(owner.pk, SCOPE_TYPE_NOTE, source.pk, [style.pk])

    response = auth_client.post(reverse("shared-note-copy", args=[source.pk]), {}, format="json")

    assert response.status_code == 201
    assert response.json()["content_md"] == "<style>\n.empty{color:gray}\n</style>"
