"""笔记接口测试：CRUD、索引文本生成、插件开关解析、筛选排序与跨用户隔离。"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

import allure
import pytest
from django.contrib.auth.models import User
from django.urls import reverse
from freezegun import freeze_time
from rest_framework.test import APIClient

from toolkit.models.folder import Folder
from toolkit.models.note import Note
from toolkit.models.plugin import (
    PLUGIN_CONFIG_STATE_DISABLED,
    PLUGIN_CONFIG_STATE_ENABLED,
    PLUGIN_CONFIG_STATE_INHERIT,
    SCOPE_TYPE_FOLDER,
    SCOPE_TYPE_NOTE,
    SCOPE_TYPE_USER,
    PluginConfig,
    PluginDefinition,
)

if TYPE_CHECKING:
    from rest_framework.response import Response

pytestmark = [
    allure.epic("笔记"),
    allure.feature("笔记接口"),
    allure.label("layer", "integration"),
    allure.severity(allure.severity_level.CRITICAL),
]

# 笔记列表接口的完整字段集合：列表项不含 ``resolved_plugins``。
NOTE_FIELDS = {
    "id",
    "folder_id",
    "title",
    "content_md",
    "content_text",
    "created_at",
    "updated_at",
}

FOREIGN_FOLDER_ERROR = "只能把笔记放到当前用户自己的文件夹下。"


def create_folder(owner: User, *, name: str = "文件夹") -> Folder:
    """直接经 ORM 建一个根级文件夹。"""
    return Folder.objects.create(owner=owner, name=name, position=0)


def create_note(
    owner: User,
    *,
    title: str = "笔记",
    content_md: str = "# 内容",
    folder: Folder | None = None,
) -> Note:
    """直接经 ORM 建一条笔记；索引文本由接口负责生成，这里留空。"""
    return Note.objects.create(owner=owner, title=title, content_md=content_md, folder=folder)


def create_definition(key: str, *, default_enabled: bool = False) -> PluginDefinition:
    """注册一个插件定义。"""
    return PluginDefinition.objects.create(key=key, name=key, default_enabled=default_enabled)


def create_config(
    owner: User,
    plugin_key: str,
    scope_type: str,
    *,
    scope_id: int | None = None,
    state: str = PLUGIN_CONFIG_STATE_ENABLED,
) -> PluginConfig:
    """为指定作用域写入一条插件开关配置。"""
    return PluginConfig.objects.create(
        owner=owner,
        plugin_key=plugin_key,
        scope_type=scope_type,
        scope_id=scope_id,
        state=state,
    )


def create_other_user(username: str = "stranger") -> User:
    """创建另一名用户，用于验证跨用户隔离。"""
    return User.objects.create_user(username=username, password="pw")  # noqa: S106 - 测试专用口令


def titles_of(response: Response) -> list[str]:
    """从分页响应中提取标题列表，便于断言筛选与排序结果。"""
    return [item["title"] for item in response.data["results"]]


@pytest.mark.django_db
def test_list_requires_authentication() -> None:
    response = APIClient().get(reverse("note-list"))

    assert response.status_code == 401


@pytest.mark.django_db
def test_create_note_generates_index_text(auth_client: APIClient, auth_user: User) -> None:
    content_md = "# 周报\n\n本周完成 **检索索引** 与 `content_text` 生成。"

    response = auth_client.post(
        reverse("note-list"),
        {"title": "周报", "content_md": content_md},
        format="json",
    )

    assert response.status_code == 201
    body = response.json()
    assert set(body) == NOTE_FIELDS
    assert body["content_md"] == content_md
    # Markdown 标记不进入索引，正文保留。
    assert "检索索引" in body["content_text"]
    assert "**" not in body["content_text"]
    assert "content_text" in body["content_text"]
    note = Note.objects.get(pk=body["id"])
    assert note.owner == auth_user
    assert note.content_md == content_md


@pytest.mark.django_db
def test_create_note_strips_embedded_script_from_index(
    auth_client: APIClient,
) -> None:
    content_md = '<script>alert("注入")</script>\n\n# 安全正文'

    response = auth_client.post(
        reverse("note-list"),
        {"title": "清洗", "content_md": content_md},
        format="json",
    )

    assert response.status_code == 201
    body = response.json()
    assert "安全正文" in body["content_text"]
    # 脚本连内容一起被丢弃，源码不进索引；Markdown 源本身原样保存。
    assert "alert" not in body["content_text"]
    assert body["content_md"] == content_md


@pytest.mark.django_db
def test_create_note_accepts_own_folder(auth_client: APIClient, auth_user: User) -> None:
    folder = create_folder(auth_user, name="工作")

    response = auth_client.post(
        reverse("note-list"),
        {"title": "归档笔记", "content_md": "# 内容", "folder_id": folder.pk},
        format="json",
    )

    assert response.status_code == 201
    assert response.json()["folder_id"] == folder.pk


@pytest.mark.django_db
def test_create_note_rejects_other_users_folder(auth_client: APIClient, auth_user: User) -> None:
    foreign = create_folder(create_other_user())

    response = auth_client.post(
        reverse("note-list"),
        {"title": "越权", "content_md": "# 内容", "folder_id": foreign.pk},
        format="json",
    )

    assert response.status_code == 400
    assert response.json() == {"folder_id": [FOREIGN_FOLDER_ERROR]}
    assert not auth_user.notes.exists()


@pytest.mark.django_db
def test_list_filters_by_folder(auth_client: APIClient, auth_user: User) -> None:
    folder = create_folder(auth_user, name="工作")
    create_note(auth_user, title="文件夹内", folder=folder)
    create_note(auth_user, title="根目录笔记")

    response = auth_client.get(reverse("note-list"), {"folder": folder.pk})

    assert response.status_code == 200
    assert titles_of(response) == ["文件夹内"]


@pytest.mark.django_db
def test_list_search_matches_title_and_index_text(auth_client: APIClient) -> None:
    # 直接经接口创建，确保 ``content_text`` 已由服务端生成。
    auth_client.post(
        reverse("note-list"),
        {"title": "会议记录", "content_md": "讨论 **季度目标** 与预算"},
        format="json",
    )
    auth_client.post(
        reverse("note-list"),
        {"title": "随手记", "content_md": "买菜清单"},
        format="json",
    )

    by_title = auth_client.get(reverse("note-list"), {"search": "会议"})
    by_content = auth_client.get(reverse("note-list"), {"search": "季度目标"})
    no_match = auth_client.get(reverse("note-list"), {"search": "不存在的关键字"})

    assert titles_of(by_title) == ["会议记录"]
    assert titles_of(by_content) == ["会议记录"]
    assert titles_of(no_match) == []


@pytest.mark.django_db
def test_list_default_ordering_is_updated_at_desc(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    with freeze_time("2026-03-01T09:00:00Z"):
        create_note(auth_user, title="较早")
    with freeze_time("2026-03-02T09:00:00Z"):
        create_note(auth_user, title="较晚")

    response = auth_client.get(reverse("note-list"))
    ordered = auth_client.get(reverse("note-list"), {"ordering": "title"})

    assert titles_of(response) == ["较晚", "较早"]
    assert titles_of(ordered) == ["较早", "较晚"]


@pytest.mark.django_db
def test_list_only_returns_own_notes(auth_client: APIClient, auth_user: User) -> None:
    create_note(auth_user, title="自己的笔记")
    create_note(create_other_user(), title="他人笔记")

    response = auth_client.get(reverse("note-list"))

    assert response.status_code == 200
    assert titles_of(response) == ["自己的笔记"]


@pytest.mark.django_db
def test_retrieve_resolves_plugins_across_four_scopes(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    create_definition("toc", default_enabled=False)
    create_definition("math", default_enabled=True)
    create_definition("chart", default_enabled=False)
    parent = create_folder(auth_user, name="父文件夹")
    child = Folder.objects.create(owner=auth_user, name="子文件夹", parent=parent, position=0)
    note = create_note(auth_user, title="跨层解析", folder=child)

    # toc：用户级开启、父文件夹关闭、子文件夹继承 → 沿父链取到关闭。
    create_config(auth_user, "toc", SCOPE_TYPE_USER, state=PLUGIN_CONFIG_STATE_ENABLED)
    create_config(
        auth_user,
        "toc",
        SCOPE_TYPE_FOLDER,
        scope_id=parent.pk,
        state=PLUGIN_CONFIG_STATE_DISABLED,
    )
    create_config(
        auth_user,
        "toc",
        SCOPE_TYPE_FOLDER,
        scope_id=child.pk,
        state=PLUGIN_CONFIG_STATE_INHERIT,
    )
    # math：各层都继承 → 回落到全局默认值 True。
    create_config(auth_user, "math", SCOPE_TYPE_USER, state=PLUGIN_CONFIG_STATE_INHERIT)
    # chart：笔记级开启 → 最近作用域覆盖全局默认值 False。
    create_config(auth_user, "chart", SCOPE_TYPE_NOTE, scope_id=note.pk)

    response = auth_client.get(reverse("note-detail", args=[note.pk]))

    assert response.status_code == 200
    body = response.json()
    assert set(body) == NOTE_FIELDS | {"resolved_plugins"}
    assert body["resolved_plugins"] == {"toc": False, "math": True, "chart": True}


@pytest.mark.django_db
def test_patch_updates_index_text_and_returns_resolved_plugins(
    auth_client: APIClient,
) -> None:
    create_definition("toc", default_enabled=True)
    note = auth_client.post(
        reverse("note-list"),
        {"title": "旧标题", "content_md": "旧内容"},
        format="json",
    ).json()

    response = auth_client.patch(
        reverse("note-detail", args=[note["id"]]),
        {"content_md": "# 新内容\n\n补充 **细节**"},
        format="json",
    )

    assert response.status_code == 200
    body = response.json()
    assert body["title"] == "旧标题"
    assert "新内容" in body["content_text"]
    assert "旧内容" not in body["content_text"]
    assert body["resolved_plugins"] == {"toc": True}


@pytest.mark.django_db
def test_patch_without_content_md_keeps_index_in_sync(
    auth_client: APIClient,
) -> None:
    note = auth_client.post(
        reverse("note-list"),
        {"title": "原标题", "content_md": "保留的正文"},
        format="json",
    ).json()

    response = auth_client.patch(
        reverse("note-detail", args=[note["id"]]),
        {"title": "新标题"},
        format="json",
    )

    assert response.status_code == 200
    assert response.json()["content_text"] == "保留的正文"


@pytest.mark.django_db
def test_patch_moves_note_to_root(auth_client: APIClient, auth_user: User) -> None:
    folder = create_folder(auth_user, name="工作")
    note = create_note(auth_user, folder=folder)

    response = auth_client.patch(
        reverse("note-detail", args=[note.pk]),
        {"folder_id": None},
        format="json",
    )

    assert response.status_code == 200
    assert response.json()["folder_id"] is None
    note.refresh_from_db()
    assert note.folder_id is None


@pytest.mark.django_db
def test_patch_other_user_note_returns_404(
    auth_client: APIClient,
    auth_user: User,  # noqa: ARG001 - 依赖夹具创建并认证当前用户
) -> None:
    foreign = create_note(create_other_user(), title="他人笔记")

    response = auth_client.patch(
        reverse("note-detail", args=[foreign.pk]),
        {"title": "篡改"},
        format="json",
    )

    assert response.status_code == 404
    foreign.refresh_from_db()
    assert foreign.title == "他人笔记"


@pytest.mark.django_db
def test_put_is_not_allowed(auth_client: APIClient, auth_user: User) -> None:
    note = create_note(auth_user)

    response = auth_client.put(
        reverse("note-detail", args=[note.pk]),
        {"title": "整体替换", "content_md": "# 新"},
        format="json",
    )

    assert response.status_code == 405


@pytest.mark.django_db
def test_delete_note_keeps_folder(auth_client: APIClient, auth_user: User) -> None:
    folder = create_folder(auth_user, name="工作")
    note = create_note(auth_user, folder=folder)

    response = auth_client.delete(reverse("note-detail", args=[note.pk]))

    assert response.status_code == 204
    assert not Note.objects.filter(pk=note.pk).exists()
    assert Folder.objects.filter(pk=folder.pk).exists()


@pytest.mark.django_db
def test_note_response_shape_has_no_extra_fields(auth_client: APIClient, auth_user: User) -> None:
    note = create_note(auth_user)
    payload: dict[str, Any] = auth_client.get(reverse("note-detail", args=[note.pk])).json()

    assert set(payload) == NOTE_FIELDS | {"resolved_plugins"}
