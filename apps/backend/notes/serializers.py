"""笔记应用的序列化器模块。

文件夹与笔记的读写序列化器集中在此：写操作接收扁平的外键主键，
读操作返回服务端派生字段（搜索索引文本、插件开关解析结果），
前端不需要自行合并或补查。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any, cast

from django.db import transaction
from rest_framework import serializers, status
from rest_framework.exceptions import APIException

from notes.models.folder import Folder
from notes.models.note import Note
from notes.models.style import NoteStyle, NoteStyleBinding
from notes.services.folder import validate_folder_parent
from notes.services.markdown import extract_plain_text, sanitize_html
from notes.services.plugin_config import resolve_plugin_config
from notes.services.style import (
    replace_scope_bindings,
    resolve_note_styles,
    scope_style_ids,
)
from plugins.models.plugin import (
    PLUGIN_CONFIG_STATE_CHOICES,
    SCOPE_TYPE_CHOICES,
    SCOPE_TYPE_FOLDER,
    SCOPE_TYPE_NOTE,
    SCOPE_TYPE_USER,
    PluginConfig,
    PluginDefinition,
)

if TYPE_CHECKING:
    from django.contrib.auth.models import User

# 样式绑定写入时的三条校验文案：重复项、非本人样式与格式非法。
STYLE_IDS_DUPLICATE_MESSAGE = "style_ids 不能包含重复的样式 ID。"
STYLE_IDS_NOT_OWNED_MESSAGE = "style_ids 中存在不存在或不属于当前用户的样式。"


def _build_style_ids_field() -> serializers.ListField:
    """构造笔记与文件夹共用的 ``style_ids`` 可写字段。

    写入语义是「该作用域样式绑定的完整快照」：空数组表示清空绑定，
    未传表示不改动；校验逻辑统一交给 :func:`_validate_style_ids`。
    """
    return serializers.ListField(
        child=serializers.IntegerField(
            min_value=1,
            error_messages={
                "invalid": "样式 ID 必须是整数。",
                "min_value": "样式 ID 必须是正整数。",
            },
        ),
        allow_empty=True,
        required=False,
        error_messages={"not_a_list": "style_ids 必须是整数数组。"},
    )


def _validate_style_ids(style_ids: list[int], owner: User) -> list[int]:
    """校验样式主键列表：不能重复且必须全部属于当前用户，否则抛出中文错误。"""
    if len(set(style_ids)) != len(style_ids):
        raise serializers.ValidationError(STYLE_IDS_DUPLICATE_MESSAGE)
    known = set(
        NoteStyle.objects.filter(owner=owner, pk__in=style_ids).values_list("pk", flat=True),
    )
    if len(known) != len(style_ids):
        raise serializers.ValidationError(STYLE_IDS_NOT_OWNED_MESSAGE)
    return style_ids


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
    # 样式绑定快照：可写多值，读取时返回当前作用域绑定的样式主键列表。
    style_ids = _build_style_ids_field()

    class Meta:
        """序列化器配置：暴露字段与只读约束。"""

        model = Folder
        fields = (
            "id",
            "parent_id",
            "name",
            "position",
            "is_public",
            "style_ids",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("id", "position", "created_at", "updated_at")

    def validate_style_ids(self, value: list[int]) -> list[int]:
        """校验样式绑定快照只能引用当前用户自己的样式模板。"""
        owner: User = self.context["request"].user
        return _validate_style_ids(value, owner)

    def to_representation(self, instance: Folder) -> dict[str, Any]:
        """序列化时附带当前文件夹自身绑定的样式主键列表。"""
        data = super().to_representation(instance)
        data["style_ids"] = scope_style_ids(
            instance.owner_id,
            SCOPE_TYPE_FOLDER,
            instance.pk,
        )
        return data

    def create(self, validated_data: dict[str, Any]) -> Folder:
        """创建文件夹，并在传入 ``style_ids`` 时写入文件夹作用域绑定。"""
        style_ids: list[int] | None = validated_data.pop("style_ids", None)
        with transaction.atomic():
            folder = super().create(validated_data)
            if style_ids is not None:
                replace_scope_bindings(folder.owner_id, SCOPE_TYPE_FOLDER, folder.pk, style_ids)
            return folder

    def update(self, instance: Folder, validated_data: dict[str, Any]) -> Folder:
        """更新文件夹，并在传入 ``style_ids`` 时以快照覆盖文件夹作用域绑定。"""
        style_ids: list[int] | None = validated_data.pop("style_ids", None)
        with transaction.atomic():
            folder = super().update(instance, validated_data)
            if style_ids is not None:
                replace_scope_bindings(folder.owner_id, SCOPE_TYPE_FOLDER, folder.pk, style_ids)
            return folder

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


NOTE_VERSION_CONFLICT_DETAIL = "笔记已在其他会话中被修改，请处理版本冲突。"


class NoteVersionConflict(APIException):
    """笔记乐观锁冲突异常：返回 409 并附带服务端当前版本号。"""

    status_code = status.HTTP_409_CONFLICT
    default_code = "note_version_conflict"

    def __init__(self, current_version: int) -> None:
        """记录服务端当前版本号，供客户端选择覆盖或加载服务器版本。

        DRF 的 ``APIException`` 构造会把字典叶子统一转成字符串 ``ErrorDetail``，
        会让整数版本号变成字符串，故先按普通错误初始化再整体替换 ``detail``。
        """
        self.current_version = current_version
        super().__init__(NOTE_VERSION_CONFLICT_DETAIL, code=self.default_code)
        self.detail = cast(
            "Any",
            {
                "detail": NOTE_VERSION_CONFLICT_DETAIL,
                "current_version": current_version,
            },
        )


class NoteConflictSerializer(serializers.Serializer[Any]):
    """笔记版本冲突响应体：错误说明与服务端当前版本号。"""

    detail = serializers.CharField(read_only=True)
    current_version = serializers.IntegerField(read_only=True)


class NoteSerializer(serializers.ModelSerializer[Note]):
    """笔记的读写序列化器。

    ``content_md`` 是 Markdown 源，可为空或省略（先创建仅含标题的空笔记），
    ``content_text`` 由服务端在保存时用 markdown-it-py 从源文本提取并作为搜索索引，
    客户端只读；``folder_id`` 可空，为空表示笔记位于根目录；``position`` 是「用户 + 文件夹」
    组内的手工顺序，新建时追加到末尾、移动时整体重排，同样只读。
    ``version`` 是响应中的只读版本号；局部更新可传 ``expected_version`` 做乐观锁
    校验，提供且与当前版本一致时更新并把 ``version`` 递增，不一致时返回 409；
    省略时保持旧调用语义，不校验也不递增版本号。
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
    # 仅用于局部更新的乐观锁前置条件，不落库也不出现在响应中。
    expected_version = serializers.IntegerField(
        write_only=True,
        required=False,
        min_value=0,
        error_messages={
            "invalid": "期望版本号必须是整数。",
            "min_value": "期望版本号不能为负数。",
        },
    )
    # 样式绑定快照：可写多值，读取时返回当前作用域绑定的样式主键列表。
    style_ids = _build_style_ids_field()

    class Meta:
        """序列化器配置：``content_text``、``version`` 与时间戳一律由服务端维护。"""

        model = Note
        fields = (
            "id",
            "folder_id",
            "title",
            "content_md",
            "content_text",
            "position",
            "is_public",
            "style_ids",
            "version",
            "expected_version",
            "created_at",
            "updated_at",
        )
        read_only_fields = (
            "id",
            "content_text",
            "position",
            "version",
            "created_at",
            "updated_at",
        )

    def validate_style_ids(self, value: list[int]) -> list[int]:
        """校验样式绑定快照只能引用当前用户自己的样式模板。"""
        owner: User = self.context["request"].user
        return _validate_style_ids(value, owner)

    def to_representation(self, instance: Note) -> dict[str, Any]:
        """序列化时附带当前笔记自身绑定的样式主键列表。"""
        data = super().to_representation(instance)
        data["style_ids"] = scope_style_ids(instance.owner_id, SCOPE_TYPE_NOTE, instance.pk)
        return data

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
        """创建笔记，并由 Markdown 源生成搜索索引文本；正文省略时按空字符串落库。

        传入 ``style_ids`` 时在同一事务内写入笔记作用域的样式绑定。
        """
        style_ids: list[int] | None = validated_data.pop("style_ids", None)
        validated_data.pop("expected_version", None)
        content_md: str = validated_data.get("content_md", "")
        validated_data["content_md"] = content_md
        validated_data["content_text"] = _build_content_text(content_md)
        with transaction.atomic():
            note = super().create(validated_data)
            if style_ids is not None:
                replace_scope_bindings(note.owner_id, SCOPE_TYPE_NOTE, note.pk, style_ids)
            return note

    def update(self, instance: Note, validated_data: dict[str, Any]) -> Note:
        """更新笔记；无论本次是否改动 ``content_md`` 都重算索引文本。

        携带 ``expected_version`` 时在行锁内比较版本：不一致抛出 409 冲突，
        一致则递增版本号后更新；省略时保持旧调用语义，不校验也不修改版本号。
        重算而非沿用旧值，可保证索引与 Markdown 源永远一致，部分更新只带
        ``title`` 时也不会把旧索引留下。传入 ``style_ids`` 时在同一事务内以
        完整快照覆盖笔记作用域的样式绑定。
        """
        style_ids: list[int] | None = validated_data.pop("style_ids", None)
        expected_version: int | None = validated_data.pop("expected_version", None)
        if expected_version is None:
            content_md: str = validated_data.get("content_md", instance.content_md)
            validated_data["content_text"] = _build_content_text(content_md)
            with transaction.atomic():
                note = super().update(instance, validated_data)
                if style_ids is not None:
                    replace_scope_bindings(note.owner_id, SCOPE_TYPE_NOTE, note.pk, style_ids)
                return note
        with transaction.atomic():
            locked = Note.objects.select_for_update().get(pk=instance.pk)
            if locked.version != expected_version:
                raise NoteVersionConflict(current_version=locked.version)
            content_md = validated_data.get("content_md", locked.content_md)
            validated_data["content_text"] = _build_content_text(content_md)
            validated_data["version"] = locked.version + 1
            note = super().update(locked, validated_data)
            if style_ids is not None:
                replace_scope_bindings(note.owner_id, SCOPE_TYPE_NOTE, note.pk, style_ids)
            return note


class NoteDetailSerializer(NoteSerializer):
    """笔记详情序列化器：在列表字段之外附带插件与样式的解析结果。

    ``resolved_plugins`` 是「笔记 → 文件夹逐级向上 → 用户 → 全局默认」就近覆盖后的
    最终开关字典，键为插件 ``key``，值为该插件在当前笔记上是否开启；
    ``resolved_styles`` 是按「笔记 → 最近祖先文件夹 → 用户全局」解析出的生效
    样式模板数组（可能多份），解析结果只读，逐层覆盖在服务端完成。
    """

    resolved_plugins = serializers.SerializerMethodField()
    resolved_styles = serializers.SerializerMethodField()

    class Meta:
        """序列化器配置：详情在列表字段之后追加 ``resolved_plugins`` 与 ``resolved_styles``。"""

        model = Note
        fields = (
            "id",
            "folder_id",
            "title",
            "content_md",
            "content_text",
            "position",
            "is_public",
            "style_ids",
            "version",
            "expected_version",
            "created_at",
            "updated_at",
            "resolved_plugins",
            "resolved_styles",
        )
        read_only_fields = (
            "id",
            "content_text",
            "position",
            "version",
            "created_at",
            "updated_at",
            "resolved_plugins",
            "resolved_styles",
        )

    def get_resolved_plugins(self, note: Note) -> dict[str, bool]:
        """按就近覆盖规则解析当前笔记上每个插件的最终开关状态。"""
        user: User = self.context["request"].user
        return resolve_plugin_config(user, note)

    def get_resolved_styles(self, note: Note) -> list[dict[str, Any]]:
        """按就近覆盖规则解析当前笔记生效的样式模板数组（可能多份）。"""
        user: User = self.context["request"].user
        styles = resolve_note_styles(user, note)
        return cast(
            "list[dict[str, Any]]",
            NoteStyleSerializer(styles, many=True, context=self.context).data,
        )


class SharedAuthorSerializer(serializers.Serializer[Any]):
    """共享笔记响应中的作者信息，仅暴露主键与用户名。"""

    id = serializers.IntegerField(read_only=True)
    username = serializers.CharField(read_only=True)


class SharedNoteListSerializer(serializers.ModelSerializer[Note]):
    """共享笔记列表项：轻量字段集合，不含正文源与作者的私有结构。"""

    author = SharedAuthorSerializer(source="owner", read_only=True)

    class Meta:
        """序列化器配置：所有字段只读，仅暴露公开所需的最小信息。"""

        model = Note
        fields = ("id", "title", "content_text", "author", "updated_at", "is_public")
        read_only_fields = ("id", "title", "content_text", "author", "updated_at", "is_public")


class SharedNoteDetailSerializer(serializers.ModelSerializer[Note]):
    """共享笔记详情：在列表字段上补充正文源、作者插件开关与作者样式 CSS。"""

    author = SharedAuthorSerializer(source="owner", read_only=True)
    resolved_plugins = serializers.SerializerMethodField()
    resolved_styles = serializers.SerializerMethodField()

    class Meta:
        """序列化器配置：详情追加 ``content_md``、``resolved_plugins`` 与 ``resolved_styles``。"""

        model = Note
        fields = (
            "id",
            "title",
            "content_text",
            "author",
            "updated_at",
            "is_public",
            "content_md",
            "resolved_plugins",
            "resolved_styles",
        )
        read_only_fields = (
            "id",
            "title",
            "content_text",
            "author",
            "updated_at",
            "is_public",
            "content_md",
            "resolved_plugins",
            "resolved_styles",
        )

    def get_resolved_plugins(self, note: Note) -> dict[str, bool]:
        """按作者自己的插件配置解析开关，保证只读预览与作者视角一致。"""
        return resolve_plugin_config(note.owner, note)

    def get_resolved_styles(self, note: Note) -> list[str]:
        """按作者自己的样式配置解析生效样式，只返回 CSS 文本数组。

        不暴露样式模板的主键与名称，避免向其他用户泄露作者的样式库信息。
        """
        return [style.css for style in resolve_note_styles(note.owner, note)]


class SharedNoteIndexSerializer(serializers.ModelSerializer[Note]):
    """共享标题索引项：只暴露定位跨用户引用所需的主键、作者与标题。"""

    username = serializers.CharField(source="owner.username", read_only=True)

    class Meta:
        """序列化器配置：所有字段只读，不包含正文。"""

        model = Note
        fields = ("id", "title", "username")
        read_only_fields = ("id", "title", "username")


class SharedNoteFolderIndexSerializer(serializers.ModelSerializer[Note]):
    """共享路径索引项：只暴露主键、作者、标题与公开文件夹路径。

    ``folder_path`` 为从根到所属文件夹的名称数组；根目录笔记为空数组；
    文件夹链没有公开文件夹（或异常环）时为 ``null``，不泄露私有文件夹名。
    """

    username = serializers.CharField(source="owner.username", read_only=True)
    folder_path = serializers.SerializerMethodField()

    class Meta:
        """序列化器配置：所有字段只读，不包含正文与私有结构。"""

        model = Note
        fields = ("id", "title", "username", "folder_path")
        read_only_fields = ("id", "title", "username", "folder_path")

    def get_folder_path(self, note: Note) -> list[str] | None:
        """读取视图预计算并注入的公开文件夹路径映射。"""
        folder_paths: dict[int, list[str] | None] = self.context["folder_paths"]
        return folder_paths.get(note.pk)


class SharedAuthorSummarySerializer(serializers.Serializer[Any]):
    """共享目录作者层节点：只暴露用户主键、用户名与可见公开笔记数量。"""

    id = serializers.IntegerField(read_only=True)
    username = serializers.CharField(read_only=True)
    note_count = serializers.IntegerField(read_only=True)


class SharedFolderNodeSerializer(serializers.Serializer[Any]):
    """共享目录文件夹节点：公开路径与笔记数量。

    ``path`` 为从根到该文件夹的公开名称数组；``null`` 表示未分组桶，
    收纳根目录笔记与所属文件夹链没有公开文件夹的笔记。
    """

    path = serializers.ListField(
        child=serializers.CharField(),
        allow_null=True,
        read_only=True,
    )
    note_count = serializers.IntegerField(read_only=True)


class SharedAuthorNoteSerializer(serializers.ModelSerializer[Note]):
    """共享目录某节点下的笔记行：轻量字段加公开文件夹路径。"""

    author = SharedAuthorSerializer(source="owner", read_only=True)
    folder_path = serializers.SerializerMethodField()

    class Meta:
        """序列化器配置：所有字段只读，不包含正文源与私有结构。"""

        model = Note
        fields = ("id", "title", "content_text", "author", "updated_at", "folder_path")
        read_only_fields = (
            "id",
            "title",
            "content_text",
            "author",
            "updated_at",
            "folder_path",
        )

    def get_folder_path(self, note: Note) -> list[str] | None:
        """读取视图预计算并注入的公开文件夹路径映射。"""
        folder_paths: dict[int, list[str] | None] = self.context["folder_paths"]
        return folder_paths.get(note.pk)


class SharedNoteCopySerializer(serializers.Serializer[Any]):
    """复制共享笔记的请求体：可选目标文件夹，必须属于当前用户。"""

    folder_id = serializers.PrimaryKeyRelatedField(
        source="folder",
        queryset=Folder.objects.all(),
        required=False,
        allow_null=True,
        error_messages={"does_not_exist": "文件夹不存在。"},
    )

    def validate_folder_id(self, value: Folder | None) -> Folder | None:
        """只允许把复制结果放进当前用户自己的文件夹。"""
        if value is None:
            return None
        owner: User = self.context["request"].user
        if value.owner_id != owner.pk:
            msg = "只能把笔记放到当前用户自己的文件夹下。"
            raise serializers.ValidationError(msg)
        return value


class NoteStyleSerializer(serializers.ModelSerializer[NoteStyle]):
    """样式模板的读写序列化器。

    ``name`` 与 ``css`` 可写；``is_global`` 由当前用户是否存在该样式的用户级
    绑定派生，只读；同一用户下名称唯一，冲突时错误定位到 ``name``。
    """

    name = serializers.CharField(
        max_length=100,
        error_messages={
            "required": "请提供样式名称。",
            "blank": "样式名称不能为空。",
            "max_length": "样式名称不能超过 100 个字符。",
        },
    )
    is_global = serializers.SerializerMethodField()

    class Meta:
        """序列化器配置：主键、全局绑定状态与更新时间只读。"""

        model = NoteStyle
        fields = ("id", "name", "css", "is_global", "updated_at")
        read_only_fields = ("id", "is_global", "updated_at")

    def validate_name(self, value: str) -> str:
        """校验同一用户下样式名称唯一，冲突时错误定位到 ``name``。"""
        owner: User = self.context["request"].user
        existing = NoteStyle.objects.filter(owner=owner, name=value)
        if self.instance is not None:
            existing = existing.exclude(pk=self.instance.pk)
        if existing.exists():
            msg = "已存在同名样式。"
            raise serializers.ValidationError(msg)
        return value

    def get_is_global(self, style: NoteStyle) -> bool:
        """返回该样式当前是否处于当前用户的全局绑定。"""
        return NoteStyleBinding.objects.filter(
            owner_id=style.owner_id,
            style=style,
            scope_type=SCOPE_TYPE_USER,
            scope_id=None,
        ).exists()


class NoteStyleGlobalBindSerializer(serializers.Serializer[Any]):
    """全局绑定切换的请求体：``bound`` 为真时绑定、为假时解绑。"""

    bound = serializers.BooleanField(
        error_messages={
            "required": "请提供 bound。",
            "invalid": "bound 必须是布尔值。",
        },
    )


class PluginConfigSerializer(serializers.ModelSerializer[PluginConfig]):
    """插件开关配置的只读序列化器。

    同一用户下，``plugin_key`` + ``scope_type`` + ``scope_id`` 组合唯一，
    即每个作用域对每个插件只有一条记录；``scope_type=user`` 时 ``scope_id`` 为空，
    其余作用域填写对应实体主键。
    """

    plugin_key = serializers.CharField(read_only=True)
    scope_type = serializers.ChoiceField(choices=SCOPE_TYPE_CHOICES, read_only=True)
    scope_id = serializers.IntegerField(read_only=True, allow_null=True)
    state = serializers.ChoiceField(choices=PLUGIN_CONFIG_STATE_CHOICES, read_only=True)

    class Meta:
        """序列化器配置：写入统一走整作用域覆盖接口，本序列化器只负责读出。"""

        model = PluginConfig
        fields = ("id", "plugin_key", "scope_type", "scope_id", "state", "created_at", "updated_at")
        read_only_fields = ("id", "created_at", "updated_at")


class PluginConfigQuerySerializer(serializers.Serializer[Any]):
    """插件配置列表的查询参数：作用域类型、作用域主键与插件键都可选。"""

    plugin_key = serializers.CharField(
        required=False,
        help_text="按插件键过滤。",
    )
    scope_type = serializers.ChoiceField(
        choices=SCOPE_TYPE_CHOICES,
        required=False,
        help_text="按作用域类型过滤。",
        error_messages={"invalid_choice": "作用域类型不在允许范围内。"},
    )
    scope_id = serializers.IntegerField(
        required=False,
        help_text="按作用域主键过滤；``scope_type=user`` 时为空。",
        error_messages={"invalid": "作用域主键必须是整数。"},
    )


class PluginConfigStateInputSerializer(serializers.Serializer[Any]):
    """单个插件的开关取值：``plugin_key`` 标识插件，``state`` 是它在目标作用域下的开关。"""

    plugin_key = serializers.CharField(
        error_messages={
            "required": "请提供插件键。",
            "blank": "插件键不能为空。",
        },
    )
    state = serializers.ChoiceField(
        choices=PLUGIN_CONFIG_STATE_CHOICES,
        error_messages={"invalid_choice": "开关状态不在允许范围内。"},
    )


# 非用户级作用域 → 校验归属所需模型；用户级作用域没有作用域主键，故不在表中。
_SCOPE_MODELS: dict[str, type[Folder | Note]] = {
    SCOPE_TYPE_FOLDER: Folder,
    SCOPE_TYPE_NOTE: Note,
}

# 错误文案里使用的中文作用域名，与上面两张表的键保持一致。
_SCOPE_LABELS: dict[str, str] = {
    SCOPE_TYPE_FOLDER: "文件夹",
    SCOPE_TYPE_NOTE: "笔记",
}


class PluginConfigBulkUpdateSerializer(serializers.Serializer[Any]):
    """批量更新单个作用域插件开关的请求体。

    ``configs`` 是该作用域的完整快照，服务端据此整作用域覆盖式写入，
    而不是与已有记录做增量合并；``scope_type=user`` 时 ``scope_id`` 为空。
    """

    scope_type = serializers.ChoiceField(
        choices=SCOPE_TYPE_CHOICES,
        error_messages={"invalid_choice": "作用域类型不在允许范围内。"},
    )
    scope_id = serializers.IntegerField(
        required=False,
        allow_null=True,
        error_messages={"invalid": "作用域主键必须是整数。"},
    )
    configs = PluginConfigStateInputSerializer(many=True)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        """校验作用域主键的必填性与归属，并确认插件键都是注册表中的有效条目。

        用户级作用域没有作用域主键，传入即报错；文件夹/笔记作用域必须提供
        属于当前用户的主键，他人或不存在的记录统一按「不存在」处理，避免借
        错误文案探测他人数据是否存在。
        """
        scope_type: str = attrs["scope_type"]
        scope_id: int | None = attrs.get("scope_id")
        if scope_type == SCOPE_TYPE_USER:
            if scope_id is not None:
                msg = "用户作用域不需要作用域主键。"
                raise serializers.ValidationError({"scope_id": msg})
        else:
            if scope_id is None:
                msg = "该作用域必须提供作用域主键。"
                raise serializers.ValidationError({"scope_id": msg})
            self._ensure_scope_owned(scope_type, scope_id)
        self._ensure_plugin_keys(attrs["configs"])
        return attrs

    def _ensure_scope_owned(self, scope_type: str, scope_id: int) -> None:
        """确认作用域主键指向当前用户自己的文件夹或笔记。"""
        model = _SCOPE_MODELS[scope_type]
        owner: User = self.context["request"].user
        if not model.objects.filter(pk=scope_id, owner=owner).exists():
            msg = f"作用域主键对应的{_SCOPE_LABELS[scope_type]}不存在。"
            raise serializers.ValidationError({"scope_id": msg})

    def _ensure_plugin_keys(self, configs: list[dict[str, Any]]) -> None:
        """确认 ``configs`` 中的插件键不重复且都已注册。"""
        keys = [item["plugin_key"] for item in configs]
        if len(set(keys)) != len(keys):
            msg = "configs 中的插件键不能重复。"
            raise serializers.ValidationError({"configs": [msg]})
        known = set(PluginDefinition.objects.filter(key__in=keys).values_list("key", flat=True))
        unknown = [key for key in keys if key not in known]
        if unknown:
            msg = f"插件不存在：{'、'.join(unknown)}。"
            raise serializers.ValidationError({"configs": [msg]})
