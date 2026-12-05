"""插件开关三态解析测试：笔记覆盖、文件夹链继承、用户回退与全局默认。"""

from __future__ import annotations

import allure
import pytest
from django.contrib.auth.models import User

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
from toolkit.services.plugin_config import resolve_plugin_config

pytestmark = [
    allure.epic("笔记"),
    allure.feature("插件开关解析"),
    allure.label("layer", "unit"),
    allure.severity(allure.severity_level.NORMAL),
]


def create_definition(key: str, *, default_enabled: bool = False) -> PluginDefinition:
    """注册一个插件定义。"""
    return PluginDefinition.objects.create(
        key=key,
        name=key,
        default_enabled=default_enabled,
    )


def create_config(
    owner: User,
    plugin_key: str,
    scope_type: str,
    *,
    scope_id: int | None = None,
    state: str = PLUGIN_CONFIG_STATE_ENABLED,
) -> PluginConfig:
    """写入一条插件开关配置。"""
    return PluginConfig.objects.create(
        owner=owner,
        plugin_key=plugin_key,
        scope_type=scope_type,
        scope_id=scope_id,
        state=state,
    )


def create_folder(owner: User, *, parent: Folder | None = None, name: str = "文件夹") -> Folder:
    """建一个文件夹。"""
    return Folder.objects.create(owner=owner, parent=parent, name=name, position=0)


def create_note(owner: User, folder: Folder | None = None) -> Note:
    """建一条笔记，默认位于根目录。"""
    return Note.objects.create(
        owner=owner,
        folder=folder,
        title="笔记",
        content_md="# 内容",
        position=0,
    )


@pytest.mark.django_db
def test_note_level_state_overrides_folder_and_user(auth_user: User) -> None:
    create_definition("toc")
    folder = create_folder(auth_user)
    note = create_note(auth_user, folder)
    create_config(auth_user, "toc", SCOPE_TYPE_USER, state=PLUGIN_CONFIG_STATE_DISABLED)
    create_config(
        auth_user, "toc", SCOPE_TYPE_FOLDER, scope_id=folder.pk, state=PLUGIN_CONFIG_STATE_DISABLED
    )
    create_config(
        auth_user, "toc", SCOPE_TYPE_NOTE, scope_id=note.pk, state=PLUGIN_CONFIG_STATE_ENABLED
    )

    assert resolve_plugin_config(auth_user, note) == {"toc": True}


@pytest.mark.django_db
def test_nearest_folder_state_overrides_farther_folder(auth_user: User) -> None:
    create_definition("toc")
    root = create_folder(auth_user, name="根")
    child = create_folder(auth_user, parent=root, name="子")
    note = create_note(auth_user, child)
    create_config(
        auth_user, "toc", SCOPE_TYPE_FOLDER, scope_id=root.pk, state=PLUGIN_CONFIG_STATE_DISABLED
    )
    create_config(
        auth_user, "toc", SCOPE_TYPE_FOLDER, scope_id=child.pk, state=PLUGIN_CONFIG_STATE_ENABLED
    )

    assert resolve_plugin_config(auth_user, note) == {"toc": True}


@pytest.mark.django_db
def test_folder_inherit_falls_through_to_user(auth_user: User) -> None:
    create_definition("toc")
    folder = create_folder(auth_user)
    note = create_note(auth_user, folder)
    create_config(
        auth_user,
        "toc",
        SCOPE_TYPE_FOLDER,
        scope_id=folder.pk,
        state=PLUGIN_CONFIG_STATE_INHERIT,
    )
    create_config(auth_user, "toc", SCOPE_TYPE_USER, state=PLUGIN_CONFIG_STATE_ENABLED)

    assert resolve_plugin_config(auth_user, note) == {"toc": True}


@pytest.mark.django_db
def test_root_note_skips_folder_chain(auth_user: User) -> None:
    create_definition("toc")
    note = create_note(auth_user)
    create_config(auth_user, "toc", SCOPE_TYPE_USER, state=PLUGIN_CONFIG_STATE_ENABLED)

    assert resolve_plugin_config(auth_user, note) == {"toc": True}


@pytest.mark.django_db
def test_user_disabled_state_is_false(auth_user: User) -> None:
    create_definition("toc")
    note = create_note(auth_user)
    create_config(auth_user, "toc", SCOPE_TYPE_USER, state=PLUGIN_CONFIG_STATE_DISABLED)

    assert resolve_plugin_config(auth_user, note) == {"toc": False}


@pytest.mark.django_db
def test_note_disabled_state_is_false(auth_user: User) -> None:
    create_definition("toc")
    note = create_note(auth_user)
    create_config(
        auth_user, "toc", SCOPE_TYPE_NOTE, scope_id=note.pk, state=PLUGIN_CONFIG_STATE_DISABLED
    )

    assert resolve_plugin_config(auth_user, note) == {"toc": False}


@pytest.mark.django_db
def test_all_inherit_falls_back_to_global_default(auth_user: User) -> None:
    create_definition("on-by-default", default_enabled=True)
    create_definition("off-by-default", default_enabled=False)
    folder = create_folder(auth_user)
    note = create_note(auth_user, folder)
    for key in ("on-by-default", "off-by-default"):
        create_config(
            auth_user,
            key,
            SCOPE_TYPE_FOLDER,
            scope_id=folder.pk,
            state=PLUGIN_CONFIG_STATE_INHERIT,
        )

    assert resolve_plugin_config(auth_user, note) == {
        "off-by-default": False,
        "on-by-default": True,
    }


@pytest.mark.django_db
def test_registry_traversal_returns_every_plugin(auth_user: User) -> None:
    create_definition("toc", default_enabled=True)
    create_definition("mermaid")
    note = create_note(auth_user)

    resolved = resolve_plugin_config(auth_user, note)

    assert set(resolved) == {"toc", "mermaid"}
    assert resolved == {"mermaid": False, "toc": True}


@pytest.mark.django_db
def test_folder_without_config_uses_farther_ancestor(auth_user: User) -> None:
    create_definition("toc")
    root = create_folder(auth_user, name="根")
    child = create_folder(auth_user, parent=root, name="子")
    note = create_note(auth_user, child)
    create_config(
        auth_user, "toc", SCOPE_TYPE_FOLDER, scope_id=root.pk, state=PLUGIN_CONFIG_STATE_ENABLED
    )

    assert resolve_plugin_config(auth_user, note) == {"toc": True}


@pytest.mark.django_db
def test_cyclic_folder_chain_terminates(auth_user: User) -> None:
    create_definition("toc")
    left = create_folder(auth_user, name="左")
    right = create_folder(auth_user, parent=left, name="右")
    # 直接改写外键绕过业务校验，构造异常环验证解析会终止。
    Folder.objects.filter(pk=left.pk).update(parent_id=right.pk)
    left = Folder.objects.get(pk=left.pk)
    note = create_note(auth_user, left)
    create_config(
        auth_user, "toc", SCOPE_TYPE_FOLDER, scope_id=right.pk, state=PLUGIN_CONFIG_STATE_ENABLED
    )

    assert resolve_plugin_config(auth_user, note) == {"toc": True}


@pytest.mark.django_db
def test_other_users_config_does_not_leak(auth_user: User) -> None:
    create_definition("toc")
    other = User.objects.create_user(username="other", password="pw")  # noqa: S106 - 测试专用口令
    note = create_note(auth_user)
    create_config(other, "toc", SCOPE_TYPE_USER, state=PLUGIN_CONFIG_STATE_ENABLED)

    assert resolve_plugin_config(auth_user, note) == {"toc": False}
