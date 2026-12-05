"""插件接口测试：注册表只读列表、开关配置过滤读取与整作用域覆盖式写入。"""

from __future__ import annotations

from typing import TYPE_CHECKING

import allure
import pytest
from django.contrib.auth.models import User
from django.urls import reverse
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
    allure.feature("插件接口"),
    allure.label("layer", "integration"),
    allure.severity(allure.severity_level.CRITICAL),
]

# 插件配置读接口的完整字段集合。
PLUGIN_CONFIG_FIELDS = {
    "id",
    "plugin_key",
    "scope_type",
    "scope_id",
    "state",
    "created_at",
    "updated_at",
}

# 插件定义读接口的完整字段集合。
PLUGIN_DEFINITION_FIELDS = {
    "id",
    "key",
    "name",
    "description",
    "default_enabled",
    "config_schema",
}


def create_definition(key: str = "toc", *, default_enabled: bool = False) -> PluginDefinition:
    """注册一个插件定义。"""
    return PluginDefinition.objects.create(
        key=key,
        name=f"插件 {key}",
        default_enabled=default_enabled,
    )


def create_config(
    owner: User,
    plugin_key: str = "toc",
    scope_type: str = SCOPE_TYPE_USER,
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


def create_folder(owner: User, *, name: str = "文件夹") -> Folder:
    """直接经 ORM 建一个根级文件夹。"""
    return Folder.objects.create(owner=owner, name=name, position=0)


def create_note(owner: User, *, title: str = "笔记") -> Note:
    """直接经 ORM 建一条笔记。"""
    return Note.objects.create(
        owner=owner,
        title=title,
        content_md="# 内容",
        position=0,
    )


def create_other_user(username: str = "stranger") -> User:
    """创建另一名用户，用于验证跨用户隔离。"""
    return User.objects.create_user(username=username, password="pw")  # noqa: S106 - 测试专用口令


def keys_of(response: Response) -> list[str]:
    """从配置数组响应中提取插件键列表，便于断言过滤与排序。"""
    return [item["plugin_key"] for item in response.data]


# ---------- 插件定义 ----------


@pytest.mark.django_db
def test_plugin_definitions_require_authentication() -> None:
    response = APIClient().get(reverse("plugin-definition-list"))

    assert response.status_code == 401


@pytest.mark.django_db
def test_plugin_definitions_list_is_unpaginated_and_sorted_by_key(
    auth_client: APIClient,
) -> None:
    create_definition("z-tool", default_enabled=True)
    create_definition("a-tool")
    create_definition("m-tool")

    response = auth_client.get(reverse("plugin-definition-list"))

    assert response.status_code == 200
    body = response.json()
    # 数组而非分页对象。
    assert isinstance(body, list)
    assert [item["key"] for item in body] == ["a-tool", "m-tool", "z-tool"]
    assert set(body[0]) == PLUGIN_DEFINITION_FIELDS
    assert body[2]["default_enabled"] is True


@pytest.mark.django_db
def test_plugin_definitions_reject_writes(auth_client: APIClient) -> None:
    response = auth_client.post(
        reverse("plugin-definition-list"),
        {"key": "new", "name": "新插件"},
        format="json",
    )

    assert response.status_code == 405
    assert not PluginDefinition.objects.exists()


# ---------- 插件配置：读取与过滤 ----------


@pytest.mark.django_db
def test_plugin_configs_require_authentication() -> None:
    response = APIClient().get(reverse("plugin-config"))

    assert response.status_code == 401


@pytest.mark.django_db
def test_plugin_configs_only_return_own_rows(auth_client: APIClient, auth_user: User) -> None:
    create_definition("toc")
    create_config(auth_user, "toc")
    create_config(create_other_user(), "toc", state=PLUGIN_CONFIG_STATE_DISABLED)

    response = auth_client.get(reverse("plugin-config"))

    assert response.status_code == 200
    body = response.json()
    assert len(body) == 1
    assert set(body[0]) == PLUGIN_CONFIG_FIELDS
    assert body[0]["state"] == PLUGIN_CONFIG_STATE_ENABLED


@pytest.mark.django_db
def test_plugin_configs_filter_by_plugin_key_and_scope(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    create_definition("toc")
    create_definition("math")
    folder = create_folder(auth_user)
    note = create_note(auth_user)
    create_config(auth_user, "toc", SCOPE_TYPE_USER)
    create_config(auth_user, "math", SCOPE_TYPE_USER, state=PLUGIN_CONFIG_STATE_DISABLED)
    create_config(auth_user, "toc", SCOPE_TYPE_FOLDER, scope_id=folder.pk)
    create_config(auth_user, "toc", SCOPE_TYPE_NOTE, scope_id=note.pk)

    by_key = auth_client.get(reverse("plugin-config"), {"plugin_key": "toc"})
    by_type = auth_client.get(reverse("plugin-config"), {"scope_type": SCOPE_TYPE_FOLDER})
    by_scope_id = auth_client.get(
        reverse("plugin-config"),
        {"scope_type": SCOPE_TYPE_FOLDER, "scope_id": str(folder.pk)},
    )

    assert keys_of(by_key) == ["toc", "toc", "toc"]
    assert {item["scope_type"] for item in by_type.json()} == {SCOPE_TYPE_FOLDER}
    assert [item["scope_id"] for item in by_scope_id.json()] == [folder.pk]


@pytest.mark.django_db
def test_plugin_configs_reject_invalid_scope_type(auth_client: APIClient) -> None:
    response = auth_client.get(reverse("plugin-config"), {"scope_type": "unknown"})

    assert response.status_code == 400
    assert response.json() == {"scope_type": ["作用域类型不在允许范围内。"]}


# ---------- 插件配置：整作用域覆盖式写入 ----------


@pytest.mark.django_db
def test_put_replaces_user_scope_configs(auth_client: APIClient, auth_user: User) -> None:
    create_definition("toc")
    create_definition("math")
    # 预置一条将被覆盖掉的旧配置。
    create_config(auth_user, "toc", SCOPE_TYPE_USER, state=PLUGIN_CONFIG_STATE_DISABLED)

    response = auth_client.put(
        reverse("plugin-config"),
        {
            "scope_type": SCOPE_TYPE_USER,
            "configs": [
                {"plugin_key": "toc", "state": PLUGIN_CONFIG_STATE_ENABLED},
                {"plugin_key": "math", "state": PLUGIN_CONFIG_STATE_INHERIT},
            ],
        },
        format="json",
    )

    assert response.status_code == 200
    body = response.json()
    assert [item["plugin_key"] for item in body] == ["math", "toc"]
    assert {item["plugin_key"]: item["state"] for item in body} == {
        "math": PLUGIN_CONFIG_STATE_INHERIT,
        "toc": PLUGIN_CONFIG_STATE_ENABLED,
    }
    assert PluginConfig.objects.filter(owner=auth_user).count() == 2


@pytest.mark.django_db
def test_put_replaces_folder_and_note_scopes(
    auth_client: APIClient,
    auth_user: User,
) -> None:
    create_definition("toc")
    create_definition("math")
    folder = create_folder(auth_user)
    note = create_note(auth_user)

    folder_response = auth_client.put(
        reverse("plugin-config"),
        {
            "scope_type": SCOPE_TYPE_FOLDER,
            "scope_id": folder.pk,
            "configs": [{"plugin_key": "toc", "state": PLUGIN_CONFIG_STATE_DISABLED}],
        },
        format="json",
    )
    note_response = auth_client.put(
        reverse("plugin-config"),
        {
            "scope_type": SCOPE_TYPE_NOTE,
            "scope_id": note.pk,
            "configs": [
                {"plugin_key": "math", "state": PLUGIN_CONFIG_STATE_ENABLED},
                {"plugin_key": "toc", "state": PLUGIN_CONFIG_STATE_INHERIT},
            ],
        },
        format="json",
    )

    assert folder_response.status_code == 200
    assert [(item["plugin_key"], item["scope_id"]) for item in folder_response.json()] == [
        ("toc", folder.pk)
    ]
    assert note_response.status_code == 200
    assert {item["plugin_key"]: item["scope_id"] for item in note_response.json()} == {
        "math": note.pk,
        "toc": note.pk,
    }


@pytest.mark.django_db
def test_put_with_empty_configs_clears_scope(auth_client: APIClient, auth_user: User) -> None:
    folder = create_folder(auth_user)
    create_config(auth_user, "toc", SCOPE_TYPE_FOLDER, scope_id=folder.pk)

    response = auth_client.put(
        reverse("plugin-config"),
        {"scope_type": SCOPE_TYPE_FOLDER, "scope_id": folder.pk, "configs": []},
        format="json",
    )

    assert response.status_code == 200
    assert response.json() == []
    assert not PluginConfig.objects.exists()


@pytest.mark.django_db
def test_put_rejects_scope_id_for_user_scope(auth_client: APIClient, auth_user: User) -> None:
    folder = create_folder(auth_user)
    create_definition("toc")

    response = auth_client.put(
        reverse("plugin-config"),
        {
            "scope_type": SCOPE_TYPE_USER,
            "scope_id": folder.pk,
            "configs": [{"plugin_key": "toc", "state": PLUGIN_CONFIG_STATE_ENABLED}],
        },
        format="json",
    )

    assert response.status_code == 400
    assert response.json() == {"scope_id": ["用户作用域不需要作用域主键。"]}
    assert not PluginConfig.objects.exists()


@pytest.mark.django_db
def test_put_requires_scope_id_for_entity_scope(auth_client: APIClient) -> None:
    create_definition("toc")

    response = auth_client.put(
        reverse("plugin-config"),
        {
            "scope_type": SCOPE_TYPE_FOLDER,
            "configs": [{"plugin_key": "toc", "state": PLUGIN_CONFIG_STATE_ENABLED}],
        },
        format="json",
    )

    assert response.status_code == 400
    assert response.json() == {"scope_id": ["该作用域必须提供作用域主键。"]}


@pytest.mark.django_db
def test_put_rejects_other_users_scope(auth_client: APIClient) -> None:
    create_definition("toc")
    foreign = create_folder(create_other_user())
    payload = {
        "scope_type": SCOPE_TYPE_FOLDER,
        "scope_id": foreign.pk,
        "configs": [{"plugin_key": "toc", "state": PLUGIN_CONFIG_STATE_ENABLED}],
    }

    response = auth_client.put(reverse("plugin-config"), payload, format="json")

    assert response.status_code == 400
    assert response.json() == {"scope_id": ["作用域主键对应的文件夹不存在。"]}
    assert not PluginConfig.objects.exists()


@pytest.mark.django_db
def test_put_rejects_missing_note_scope(auth_client: APIClient) -> None:
    create_definition("toc")

    response = auth_client.put(
        reverse("plugin-config"),
        {
            "scope_type": SCOPE_TYPE_NOTE,
            "scope_id": 999_999,
            "configs": [{"plugin_key": "toc", "state": PLUGIN_CONFIG_STATE_ENABLED}],
        },
        format="json",
    )

    assert response.status_code == 400
    assert response.json() == {"scope_id": ["作用域主键对应的笔记不存在。"]}


@pytest.mark.django_db
def test_put_rejects_duplicate_plugin_keys(auth_client: APIClient) -> None:
    create_definition("toc")

    response = auth_client.put(
        reverse("plugin-config"),
        {
            "scope_type": SCOPE_TYPE_USER,
            "configs": [
                {"plugin_key": "toc", "state": PLUGIN_CONFIG_STATE_ENABLED},
                {"plugin_key": "toc", "state": PLUGIN_CONFIG_STATE_DISABLED},
            ],
        },
        format="json",
    )

    assert response.status_code == 400
    assert response.json() == {"configs": ["configs 中的插件键不能重复。"]}


@pytest.mark.django_db
def test_put_rejects_unknown_plugin_key(auth_client: APIClient) -> None:
    create_definition("toc")

    response = auth_client.put(
        reverse("plugin-config"),
        {
            "scope_type": SCOPE_TYPE_USER,
            "configs": [
                {"plugin_key": "toc", "state": PLUGIN_CONFIG_STATE_ENABLED},
                {"plugin_key": "missing", "state": PLUGIN_CONFIG_STATE_ENABLED},
            ],
        },
        format="json",
    )

    assert response.status_code == 400
    assert response.json() == {"configs": ["插件不存在：missing。"]}
    assert not PluginConfig.objects.exists()


@pytest.mark.django_db
def test_put_rejects_invalid_state(auth_client: APIClient) -> None:
    create_definition("toc")

    response = auth_client.put(
        reverse("plugin-config"),
        {
            "scope_type": SCOPE_TYPE_USER,
            "configs": [{"plugin_key": "toc", "state": "sometimes"}],
        },
        format="json",
    )

    assert response.status_code == 400
    # 列表序列化器的字段错误按索引降级成字典键（DRF 默认开启
    # ``LIST_SERIALIZER_ERRORS_AS_DICT``），故错误定位为 ``configs.0.state``。
    assert response.json()["configs"]["0"]["state"] == ["开关状态不在允许范围内。"]
