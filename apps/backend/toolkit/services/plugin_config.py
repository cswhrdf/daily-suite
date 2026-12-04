"""插件开关三态解析的服务模块。

笔记详情需要返回「当前笔记上每个插件最终是否开启」的完整字典。解析按就近覆盖：
笔记级 → 最近的文件夹级（沿父链向上）→ 用户级 → 全局默认值。只有 ``inherit``
会继续向上找，「开启/关闭」都会终止当前插件的解析。

本模块只做读取与合并，不负责校验写入；批量写入与作用域校验由后续的序列化器层
负责。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, cast

from toolkit.models.plugin import (
    PLUGIN_CONFIG_STATE_ENABLED,
    PLUGIN_CONFIG_STATE_INHERIT,
    SCOPE_TYPE_FOLDER,
    SCOPE_TYPE_NOTE,
    SCOPE_TYPE_USER,
    PluginConfig,
    PluginDefinition,
)

if TYPE_CHECKING:
    from django.contrib.auth.models import User

    from toolkit.models.folder import Folder
    from toolkit.models.note import Note


def resolve_plugin_config(user: User, note: Note) -> dict[str, bool]:
    """返回 ``user`` 在 ``note`` 上看到的全部插件开关字典。

    字典覆盖注册表中的所有插件，键为插件 ``key``，值为最终是否开启。解析链按
    「笔记 → 文件夹链（由近及远）→ 用户 → ``default_enabled``」逐层取值，第一个
    非 ``inherit`` 的配置生效。
    """
    note_states = _scope_states(user, SCOPE_TYPE_NOTE, note.pk)
    folder_states = _folder_chain_states(user, note.folder)
    user_states = _scope_states(user, SCOPE_TYPE_USER, None)

    resolved: dict[str, bool] = {}
    for key, default_enabled in PluginDefinition.objects.values_list("key", "default_enabled"):
        state = _first_explicit_state(
            note_states.get(key),
            folder_states.get(key),
            user_states.get(key),
        )
        resolved[key] = default_enabled if state is None else state == PLUGIN_CONFIG_STATE_ENABLED
    return resolved


def _first_explicit_state(*states: str | None) -> str | None:
    """返回第一个非 ``inherit`` 的配置值；全部缺失或继承时返回 ``None``。"""
    for state in states:
        if state is not None and state != PLUGIN_CONFIG_STATE_INHERIT:
            return state
    return None


def _scope_states(user: User, scope_type: str, scope_id: int | None) -> dict[str, str]:
    """读取某用户在某作用域下的插件开关，返回「插件键 → 状态」字典。"""
    rows = PluginConfig.objects.filter(
        owner=user,
        scope_type=scope_type,
        scope_id=scope_id,
    ).values_list("plugin_key", "state")
    return dict(rows)


def _folder_chain_states(user: User, folder: Folder | None) -> dict[str, str]:
    """沿父链收集文件夹级开关，返回每个插件最近的「非继承」状态。

    ``folder`` 为空表示笔记位于根目录，直接跳到用户级。父链若出现异常环
    （数据库被手工改坏），遍历到重复文件夹时终止，避免死循环。
    """
    if folder is None:
        return {}
    chain: list[Folder] = []
    seen: set[int] = set()
    current: Folder | None = folder
    while current is not None:
        if current.pk in seen:
            break
        seen.add(current.pk)
        chain.append(current)
        current = current.parent

    rows = PluginConfig.objects.filter(
        owner=user,
        scope_type=SCOPE_TYPE_FOLDER,
        scope_id__in=[item.pk for item in chain],
    ).values_list("scope_id", "plugin_key", "state")
    by_folder: dict[int, dict[str, str]] = {}
    for scope_id, plugin_key, state in rows:
        # 文件夹作用域写入时必有主键；数据库层允许为空，静态收窄即可。
        by_folder.setdefault(cast("int", scope_id), {})[plugin_key] = state

    resolved: dict[str, str] = {}
    # ``chain`` 由近及远排列，先写入的即最近文件夹的配置。
    for item in chain:
        for plugin_key, state in by_folder.get(item.pk, {}).items():
            if state != PLUGIN_CONFIG_STATE_INHERIT:
                resolved.setdefault(plugin_key, state)
    return resolved
