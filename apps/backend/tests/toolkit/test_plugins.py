"""插件注册表与插件开关配置模型的测试：默认值、choices、唯一约束。"""

from __future__ import annotations

import allure
import pytest
from django.contrib.auth.models import User
from django.db import IntegrityError, transaction

from toolkit.models.plugin import (
    PLUGIN_CONFIG_STATE_CHOICES,
    PLUGIN_CONFIG_STATE_INHERIT,
    SCOPE_TYPE_CHOICES,
    SCOPE_TYPE_FOLDER,
    SCOPE_TYPE_NOTE,
    SCOPE_TYPE_USER,
    PluginConfig,
    PluginDefinition,
)

pytestmark = [
    allure.epic("笔记"),
    allure.feature("插件注册与开关"),
    allure.label("layer", "unit"),
    allure.severity(allure.severity_level.NORMAL),
]


def create_definition(
    key: str = "toc",
    *,
    name: str = "目录",
    default_enabled: bool = False,
) -> PluginDefinition:
    """直接经 ORM 注册一个插件定义。"""
    return PluginDefinition.objects.create(
        key=key,
        name=name,
        default_enabled=default_enabled,
    )


def create_config(
    owner: User,
    *,
    plugin_key: str = "toc",
    scope_type: str = SCOPE_TYPE_USER,
    scope_id: int | None = None,
    state: str = PLUGIN_CONFIG_STATE_INHERIT,
) -> PluginConfig:
    """直接经 ORM 建一条插件开关配置。"""
    return PluginConfig.objects.create(
        owner=owner,
        plugin_key=plugin_key,
        scope_type=scope_type,
        scope_id=scope_id,
        state=state,
    )


@pytest.mark.django_db
def test_definition_defaults_and_str() -> None:
    definition = create_definition(key="toc", name="目录")

    assert definition.description == ""
    assert definition.default_enabled is False
    assert definition.config_schema is None
    assert str(definition) == "目录"


@pytest.mark.django_db
def test_definition_is_sorted_by_key() -> None:
    create_definition(key="z-tool", name="Z")
    create_definition(key="a-tool", name="A")

    assert [item.key for item in PluginDefinition.objects.all()] == ["a-tool", "z-tool"]


@pytest.mark.django_db
def test_definition_key_is_globally_unique() -> None:
    create_definition(key="toc")

    with pytest.raises(IntegrityError), transaction.atomic():
        create_definition(key="toc", name="重复")


@pytest.mark.django_db
def test_config_defaults_and_str(auth_user: User) -> None:
    config = create_config(auth_user, plugin_key="toc", scope_type=SCOPE_TYPE_USER)

    assert config.state == PLUGIN_CONFIG_STATE_INHERIT
    assert config.scope_id is None
    assert str(config) == "toc@user"


def test_choices_are_value_and_label_pairs() -> None:
    assert SCOPE_TYPE_CHOICES == (
        (SCOPE_TYPE_USER, "用户作用域"),
        (SCOPE_TYPE_FOLDER, "文件夹作用域"),
        (SCOPE_TYPE_NOTE, "笔记作用域"),
    )
    assert PLUGIN_CONFIG_STATE_CHOICES == (
        ("inherit", "继承上层"),
        ("enabled", "强制开启"),
        ("disabled", "强制关闭"),
    )


@pytest.mark.django_db
def test_user_scope_rejects_duplicate_with_null_scope_id(auth_user: User) -> None:
    create_config(auth_user, scope_type=SCOPE_TYPE_USER)

    # 用户级 scope_id 为 NULL，普通唯一约束不会去重，条件唯一约束必须拦住。
    with pytest.raises(IntegrityError), transaction.atomic():
        create_config(auth_user, scope_type=SCOPE_TYPE_USER, state="enabled")


@pytest.mark.django_db
def test_scoped_scope_rejects_duplicate_scope_id(auth_user: User) -> None:
    create_config(auth_user, scope_type=SCOPE_TYPE_FOLDER, scope_id=1)

    with pytest.raises(IntegrityError), transaction.atomic():
        create_config(auth_user, scope_type=SCOPE_TYPE_FOLDER, scope_id=1, state="disabled")


@pytest.mark.django_db
def test_same_plugin_allows_different_scope_ids(auth_user: User) -> None:
    create_config(auth_user, scope_type=SCOPE_TYPE_FOLDER, scope_id=1)
    create_config(auth_user, scope_type=SCOPE_TYPE_FOLDER, scope_id=2)
    create_config(auth_user, scope_type=SCOPE_TYPE_NOTE, scope_id=1)

    assert PluginConfig.objects.filter(owner=auth_user, plugin_key="toc").count() == 3


@pytest.mark.django_db
def test_same_scope_allows_different_plugin_keys(auth_user: User) -> None:
    create_config(auth_user, plugin_key="toc")
    create_config(auth_user, plugin_key="mermaid")

    assert PluginConfig.objects.filter(owner=auth_user).count() == 2


@pytest.mark.django_db
def test_other_user_may_reuse_same_scope(auth_user: User) -> None:
    other = User.objects.create_user(username="other", password="pw")  # noqa: S106 - 测试专用口令
    create_config(auth_user, scope_type=SCOPE_TYPE_FOLDER, scope_id=1)
    create_config(other, scope_type=SCOPE_TYPE_FOLDER, scope_id=1)

    assert PluginConfig.objects.filter(scope_type=SCOPE_TYPE_FOLDER, scope_id=1).count() == 2
