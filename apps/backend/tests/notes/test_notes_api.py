"""笔记接口测试：CRUD、索引文本生成、插件开关解析、筛选排序与跨用户隔离。"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

import allure
import pytest
from django.contrib.auth.models import User
from django.urls import reverse
from rest_framework.test import APIClient

from notes.models.folder import Folder
from notes.models.note import Note
from plugins.models.plugin import (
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
    "position",
    "is_public",
    "style_ids",
    "version",
    "created_at",
    "updated_at",
}

FOREIGN_FOLDER_ERROR = "只能把笔记放到当前用户自己的文件夹下。"
FOLDER_NOT_FOUND_ERROR = "文件夹不存在。"
NOTE_MOVE_DUPLICATE_ERROR = "ordered_ids 中不能包含重复的笔记 ID。"
NOTE_MOVE_FOREIGN_ERROR = "ordered_ids 中存在不属于当前用户的笔记 ID。"
NOTE_MOVE_INCOMPLETE_ERROR = "ordered_ids 必须包含目标文件夹下的全部笔记。"


def create_folder(owner: User, *, name: str = "文件夹") -> Folder:
    """直接经 ORM 建一个根级文件夹。"""
    return Folder.objects.create(owner=owner, name=name, position=0)


def create_note(
    owner: User,
    *,
    title: str = "笔记",
    content_md: str = "# 内容",
    folder: Folder | None = None,
    position: int = 0,
) -> Note:
    """直接经 ORM 建一条笔记；索引文本由接口负责生成，这里留空。"""
    return Note.objects.create(
        owner=owner,
        title=title,
        content_md=content_md,
        folder=folder,
        position=position,
    )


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
def test_create_note_allows_title_only_with_empty_content(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    response = auth_client.post(reverse("note-list"), {"title": "仅标题"}, format="json")

    assert response.status_code == 201
    body = response.json()
    assert body["title"] == "仅标题"
    assert body["content_md"] == ""
    assert body["content_text"] == ""
    note = Note.objects.get(pk=body["id"])
    assert note.owner == auth_user
    assert note.content_md == ""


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
def test_list_default_ordering_is_position(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    create_note(auth_user, title="b", position=0)
    create_note(auth_user, title="a", position=1)

    response = auth_client.get(reverse("note-list"))
    ordered = auth_client.get(reverse("note-list"), {"ordering": "title"})

    assert titles_of(response) == ["b", "a"]
    assert titles_of(ordered) == ["a", "b"]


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
    assert set(body) == NOTE_FIELDS | {"resolved_plugins", "resolved_styles"}
    assert body["resolved_plugins"] == {"toc": False, "math": True, "chart": True}


@pytest.mark.django_db
def test_create_note_starts_at_version_zero_and_ignores_expected_version(
    auth_client: APIClient,
) -> None:
    response = auth_client.post(
        reverse("note-list"),
        {"title": "版本起点", "content_md": "# 正文", "expected_version": 5},
        format="json",
    )

    assert response.status_code == 201
    body = response.json()
    assert body["version"] == 0
    assert "expected_version" not in body
    note = Note.objects.get(pk=body["id"])
    assert note.version == 0


@pytest.mark.django_db
def test_patch_with_expected_version_increments_version(auth_client: APIClient) -> None:
    note = auth_client.post(
        reverse("note-list"),
        {"title": "乐观锁", "content_md": "初稿"},
        format="json",
    ).json()

    first = auth_client.patch(
        reverse("note-detail", args=[note["id"]]),
        {"content_md": "第二稿", "expected_version": 0},
        format="json",
    )
    second = auth_client.patch(
        reverse("note-detail", args=[note["id"]]),
        {"content_md": "第三稿", "expected_version": 1},
        format="json",
    )

    assert first.status_code == 200
    assert first.json()["version"] == 1
    assert "expected_version" not in first.json()
    assert second.status_code == 200
    assert second.json()["version"] == 2
    assert second.json()["content_md"] == "第三稿"
    note_obj = Note.objects.get(pk=note["id"])
    assert note_obj.version == 2
    assert note_obj.content_md == "第三稿"


@pytest.mark.django_db
def test_patch_with_stale_expected_version_returns_409(auth_client: APIClient) -> None:
    created = auth_client.post(
        reverse("note-list"),
        {"title": "冲突", "content_md": "初稿"},
        format="json",
    ).json()
    auth_client.patch(
        reverse("note-detail", args=[created["id"]]),
        {"content_md": "新窗口保存", "expected_version": 0},
        format="json",
    )

    response = auth_client.patch(
        reverse("note-detail", args=[created["id"]]),
        {"content_md": "旧窗口覆盖", "expected_version": 0},
        format="json",
    )

    assert response.status_code == 409
    assert response.json() == {
        "detail": "笔记已在其他会话中被修改，请处理版本冲突。",
        "current_version": 1,
    }
    note_obj = Note.objects.get(pk=created["id"])
    assert note_obj.content_md == "新窗口保存"
    assert note_obj.version == 1


@pytest.mark.django_db
def test_patch_rejects_negative_expected_version(auth_client: APIClient) -> None:
    created = auth_client.post(
        reverse("note-list"),
        {"title": "非法版本", "content_md": "正文"},
        format="json",
    ).json()

    response = auth_client.patch(
        reverse("note-detail", args=[created["id"]]),
        {"content_md": "正文", "expected_version": -1},
        format="json",
    )

    assert response.status_code == 400
    assert response.json() == {"expected_version": ["期望版本号不能为负数。"]}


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
    assert response.json()["version"] == 0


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

    assert set(payload) == NOTE_FIELDS | {"resolved_plugins", "resolved_styles"}


@pytest.mark.django_db
def test_create_note_appends_position_within_folder(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    folder = create_folder(auth_user, name="工作")
    other = create_folder(auth_user, name="生活")
    create_note(auth_user, title="已有一", folder=folder, position=0)
    create_note(auth_user, title="已有二", folder=folder, position=1)
    create_note(auth_user, title="另一个文件夹", folder=other, position=0)
    create_note(auth_user, title="根目录", position=0)

    in_folder = auth_client.post(
        reverse("note-list"),
        {"title": "新笔记", "content_md": "# 内容", "folder_id": folder.pk},
        format="json",
    )
    in_root = auth_client.post(
        reverse("note-list"),
        {"title": "根目录新笔记", "content_md": "# 内容"},
        format="json",
    )

    assert in_folder.status_code == 201
    assert in_folder.json()["position"] == 2
    assert in_root.status_code == 201
    assert in_root.json()["position"] == 1


@pytest.mark.django_db
def test_move_note_to_other_folder_rewrites_target_order(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    source = create_folder(auth_user, name="源")
    target = create_folder(auth_user, name="目标")
    staying = create_note(auth_user, title="留在源", folder=source, position=0)
    moving = create_note(auth_user, title="待移动", folder=source, position=1)
    existing = create_note(auth_user, title="目标已有", folder=target, position=0)

    response = auth_client.post(
        reverse("note-move", args=[moving.pk]),
        {"folder_id": target.pk, "ordered_ids": [existing.pk, moving.pk]},
        format="json",
    )

    assert response.status_code == 200
    body = response.json()
    assert [item["id"] for item in body] == [existing.pk, moving.pk]
    assert [item["position"] for item in body] == [0, 1]
    moving.refresh_from_db()
    assert moving.folder_id == target.pk
    assert moving.position == 1
    assert Note.objects.get(pk=existing.pk).position == 0
    assert Note.objects.get(pk=staying.pk).position == 0


@pytest.mark.django_db
def test_move_note_to_root(auth_client: APIClient, auth_user: User) -> None:
    folder = create_folder(auth_user, name="工作")
    moving = create_note(auth_user, title="待移动到根", folder=folder, position=0)
    root_note = create_note(auth_user, title="根级已有", position=0)

    response = auth_client.post(
        reverse("note-move", args=[moving.pk]),
        {"folder_id": None, "ordered_ids": [root_note.pk, moving.pk]},
        format="json",
    )

    assert response.status_code == 200
    assert [item["id"] for item in response.json()] == [root_note.pk, moving.pk]
    assert [item["position"] for item in response.json()] == [0, 1]
    moving.refresh_from_db()
    assert moving.folder_id is None


@pytest.mark.django_db
def test_move_note_rejects_other_users_folder(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    note = create_note(auth_user, title="自己的笔记")
    foreign = create_folder(create_other_user())

    response = auth_client.post(
        reverse("note-move", args=[note.pk]),
        {"folder_id": foreign.pk, "ordered_ids": [note.pk]},
        format="json",
    )

    assert response.status_code == 400
    assert response.json() == {"folder_id": [FOREIGN_FOLDER_ERROR]}
    note.refresh_from_db()
    assert note.folder_id is None
    assert note.position == 0


@pytest.mark.django_db
def test_move_note_rejects_unknown_folder(auth_client: APIClient, auth_user: User) -> None:
    note = create_note(auth_user)

    response = auth_client.post(
        reverse("note-move", args=[note.pk]),
        {"folder_id": 999_999, "ordered_ids": [note.pk]},
        format="json",
    )

    assert response.status_code == 400
    assert response.json() == {"folder_id": [FOLDER_NOT_FOUND_ERROR]}
    note.refresh_from_db()
    assert note.folder_id is None


@pytest.mark.django_db
def test_move_note_with_duplicate_ids_returns_400(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    note = create_note(auth_user)

    response = auth_client.post(
        reverse("note-move", args=[note.pk]),
        {"folder_id": None, "ordered_ids": [note.pk, note.pk]},
        format="json",
    )

    assert response.status_code == 400
    assert response.json() == [NOTE_MOVE_DUPLICATE_ERROR]
    note.refresh_from_db()
    assert note.position == 0


@pytest.mark.django_db
def test_move_note_with_incomplete_ids_returns_400(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    folder = create_folder(auth_user, name="目标")
    moving = create_note(auth_user, title="待移动")
    existing = create_note(auth_user, title="目标已有", folder=folder, position=0)

    response = auth_client.post(
        reverse("note-move", args=[moving.pk]),
        {"folder_id": folder.pk, "ordered_ids": [moving.pk]},
        format="json",
    )

    assert response.status_code == 400
    assert response.json() == [NOTE_MOVE_INCOMPLETE_ERROR]
    moving.refresh_from_db()
    existing.refresh_from_db()
    assert moving.folder_id is None
    assert existing.position == 0


@pytest.mark.django_db
def test_move_note_with_foreign_id_returns_400(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    note = create_note(auth_user)
    foreign = create_note(create_other_user(), title="他人笔记")

    response = auth_client.post(
        reverse("note-move", args=[note.pk]),
        {"folder_id": None, "ordered_ids": [note.pk, foreign.pk]},
        format="json",
    )

    assert response.status_code == 400
    assert response.json() == [NOTE_MOVE_FOREIGN_ERROR]
    note.refresh_from_db()
    assert note.position == 0
    assert Note.objects.get(pk=foreign.pk).position == 0


@pytest.mark.django_db
def test_move_note_with_ids_from_another_folder_returns_400(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    source = create_folder(auth_user, name="源")
    target = create_folder(auth_user, name="目标")
    moving = create_note(auth_user, title="待移动", folder=source)
    other_folder_note = create_note(auth_user, title="另一个文件夹", folder=source, position=1)
    target_note = create_note(auth_user, title="目标已有", folder=target)

    response = auth_client.post(
        reverse("note-move", args=[moving.pk]),
        {"folder_id": target.pk, "ordered_ids": [target_note.pk, other_folder_note.pk]},
        format="json",
    )

    assert response.status_code == 400
    assert response.json() == [NOTE_MOVE_INCOMPLETE_ERROR]
    moving.refresh_from_db()
    assert moving.folder_id == source.pk


@pytest.mark.django_db
def test_move_other_users_note_returns_404(auth_client: APIClient) -> None:
    foreign = create_note(create_other_user(), title="他人笔记")

    response = auth_client.post(
        reverse("note-move", args=[foreign.pk]),
        {"folder_id": None, "ordered_ids": [foreign.pk]},
        format="json",
    )

    assert response.status_code == 404
    assert Note.objects.get(pk=foreign.pk).folder_id is None
