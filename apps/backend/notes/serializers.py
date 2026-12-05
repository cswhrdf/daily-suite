"""笔记应用的序列化器模块。

文件夹与笔记的读写序列化器集中在此：写操作接收扁平的外键主键，
读操作返回服务端派生字段（搜索索引文本、插件开关解析结果），
前端不需要自行合并或补查。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from rest_framework import serializers

from notes.models.folder import Folder
from notes.models.note import Note
from notes.services.folder import validate_folder_parent
from notes.services.markdown import extract_plain_text, sanitize_html

# 插件解析服务本阶段仍留在 toolkit，故暂时跨应用导入；阶段 7 迁移插件模型后
# 改为从 notes.services.plugin_config 导入，届时删除该跨应用依赖。
from toolkit.services.plugin_config import resolve_plugin_config

if TYPE_CHECKING:
    from django.contrib.auth.models import User


class NoteMoveSerializer(serializers.Serializer[Any]):
    """笔记移动的请求体：目标文件夹与该文件夹下全部笔记主键的有序列表。"""

    folder_id = serializers.PrimaryKeyRelatedField(
        source="folder",
        queryset=Folder.objects.all(),
        required=False,
        allow_null=True,
        error_messages={"does_not_exist": "文件夹不存在。"},
    )
    ordered_ids = serializers.ListField(
        child=serializers.IntegerField(error_messages={"invalid": "笔记 ID 必须是整数。"}),
        allow_empty=False,
        error_messages={
            "required": "请提供 ordered_ids。",
            "not_a_list": "ordered_ids 必须是整数列表。",
            "empty": "ordered_ids 不能为空。",
        },
    )


class FolderMoveSerializer(serializers.Serializer[Any]):
    """文件夹移动的请求体：目标父级与该父级下全部同级文件夹主键的有序列表。"""

    parent_id = serializers.PrimaryKeyRelatedField(
        source="parent",
        queryset=Folder.objects.all(),
        required=False,
        allow_null=True,
        error_messages={"does_not_exist": "上级文件夹不存在。"},
    )
    ordered_ids = serializers.ListField(
        child=serializers.IntegerField(error_messages={"invalid": "文件夹 ID 必须是整数。"}),
        allow_empty=False,
        error_messages={
            "required": "请提供 ordered_ids。",
            "not_a_list": "ordered_ids 必须是整数列表。",
            "empty": "ordered_ids 不能为空。",
        },
    )


class FolderSerializer(serializers.ModelSerializer[Folder]):
    """文件夹的读写序列化器。

    ``parent_id`` 可空，为空表示根级文件夹；``position`` 由服务端维护
    （新建时追加到同级末尾），客户端即使传入也会被忽略。
    列表返回扁平结构，前端按 ``parent_id`` 自行组树。
    """

    # 上级文件夹对外统一用 ``parent_id`` 表达，与笔记、待办的外键风格保持一致。
    parent_id = serializers.PrimaryKeyRelatedField(
        source="parent",
        queryset=Folder.objects.all(),
        required=False,
        allow_null=True,
        error_messages={"does_not_exist": "上级文件夹不存在。"},
    )

    class Meta:
        """序列化器配置：暴露字段与只读约束。"""

        model = Folder
        fields = ("id", "parent_id", "name", "position", "created_at", "updated_at")
        read_only_fields = ("id", "position", "created_at", "updated_at")

    def validate_parent_id(self, value: Folder | None) -> Folder | None:
        """校验上级文件夹的归属与层级，违反时错误定位到 ``parent_id``。

        跨用户主键同样能通过存在性校验，因此先按归属拦一次；防环规则收敛在
        :func:`notes.services.folder.validate_folder_parent`，本方法只负责转交，
        让接口错误与模型层共用同一套中文文案。
        """
        if value is None:
            return None
        owner: User = self.context["request"].user
        if value.owner_id != owner.pk:
            msg = "只能把文件夹挂到当前用户自己的文件夹下。"
            raise serializers.ValidationError(msg)
        validate_folder_parent(value, current=self.instance)
        return value


def _build_content_text(markdown_source: str) -> str:
    """把 Markdown 源清洗内嵌 HTML 后提取为搜索索引文本。

    ``content_md`` 本身原样落库，清洗只作用于派生索引：先按白名单去掉 Markdown
    中内嵌的危险 HTML（脚本、事件属性等），再抽取纯文本，避免脚本源码进入索引。
    """
    return extract_plain_text(sanitize_html(markdown_source))


class NoteSerializer(serializers.ModelSerializer[Note]):
    """笔记的读写序列化器。

    ``content_md`` 是 Markdown 源，``content_text`` 由服务端在保存时用
    markdown-it-py 从源文本提取并作为搜索索引，客户端只读；
    ``folder_id`` 可空，为空表示笔记位于根目录；``position`` 是「用户 + 文件夹」
    组内的手工顺序，新建时追加到末尾、移动时整体重排，同样只读。
    列表、新建与局部更新的请求体共用本 schema，详情响应额外返回 ``resolved_plugins``。
    """

    # 所属文件夹对外用 ``folder_id`` 表达，可空表示笔记位于根目录。
    folder_id = serializers.PrimaryKeyRelatedField(
        source="folder",
        queryset=Folder.objects.all(),
        required=False,
        allow_null=True,
        error_messages={"does_not_exist": "文件夹不存在。"},
    )

    class Meta:
        """序列化器配置：``content_text`` 与时间戳一律由服务端维护。"""

        model = Note
        fields = (
            "id",
            "folder_id",
            "title",
            "content_md",
            "content_text",
            "position",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("id", "content_text", "position", "created_at", "updated_at")

    def validate_folder_id(self, value: Folder | None) -> Folder | None:
        """只允许把笔记放进当前用户自己的文件夹。"""
        if value is None:
            return None
        owner: User = self.context["request"].user
        if value.owner_id != owner.pk:
            msg = "只能把笔记放到当前用户自己的文件夹下。"
            raise serializers.ValidationError(msg)
        return value

    def create(self, validated_data: dict[str, Any]) -> Note:
        """创建笔记，并由 Markdown 源生成搜索索引文本。"""
        validated_data["content_text"] = _build_content_text(validated_data["content_md"])
        return super().create(validated_data)

    def update(self, instance: Note, validated_data: dict[str, Any]) -> Note:
        """更新笔记；无论本次是否改动 ``content_md`` 都重算索引文本。

        重算而非沿用旧值，可保证索引与 Markdown 源永远一致，部分更新只带
        ``title`` 时也不会把旧索引留下。
        """
        content_md: str = validated_data.get("content_md", instance.content_md)
        validated_data["content_text"] = _build_content_text(content_md)
        return super().update(instance, validated_data)


class NoteDetailSerializer(NoteSerializer):
    """笔记详情序列化器：在列表字段之外附带插件开关的解析结果。

    ``resolved_plugins`` 是「笔记 → 文件夹逐级向上 → 用户 → 全局默认」就近覆盖后的
    最终开关字典，键为插件 ``key``，值为该插件在当前笔记上是否开启；
    解析结果只读，逐层覆盖在服务端完成，客户端不需要自行合并。
    """

    resolved_plugins = serializers.SerializerMethodField()

    class Meta:
        """序列化器配置：详情在列表字段之后追加 ``resolved_plugins``。"""

        model = Note
        fields = (
            "id",
            "folder_id",
            "title",
            "content_md",
            "content_text",
            "position",
            "created_at",
            "updated_at",
            "resolved_plugins",
        )
        read_only_fields = (
            "id",
            "content_text",
            "position",
            "created_at",
            "updated_at",
            "resolved_plugins",
        )

    def get_resolved_plugins(self, note: Note) -> dict[str, bool]:
        """按就近覆盖规则解析当前笔记上每个插件的最终开关状态。"""
        user: User = self.context["request"].user
        return resolve_plugin_config(user, note)
