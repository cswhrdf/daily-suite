"""插件定义接口测试：注册表只读列表的认证、排序与拒写行为。"""

from __future__ import annotations

import allure
import pytest
from django.urls import reverse
from rest_framework.test import APIClient

from plugins.models.plugin import PluginDefinition

pytestmark = [
    allure.epic("笔记"),
    allure.feature("插件接口"),
    allure.label("layer", "integration"),
    allure.severity(allure.severity_level.CRITICAL),
]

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
