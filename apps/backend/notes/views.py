"""笔记应用的视图模块。

文件夹与笔记的视图集共用「按归属用户过滤 + 新建时写入归属」的基类规则，
排序位置的重排统一交给 :mod:`core.services.ordering`；
认证与权限沿用全局 DRF 配置，本模块不覆盖认证类。
"""

from __future__ import annotations

import json
from typing import TYPE_CHECKING, Any, cast

from django.contrib.auth.models import User
from django.db import transaction
from django.db.models import Count, Q
from django_filters.rest_framework import DjangoFilterBackend
from drf_spectacular.utils import (
    OpenApiParameter,
    OpenApiResponse,
    extend_schema,
    extend_schema_view,
)
from rest_framework import serializers, viewsets
from rest_framework.decorators import action
from rest_framework.filters import OrderingFilter
from rest_framework.response import Response
from rest_framework.views import APIView

from core.services.ordering import (
    OrderingMessages,
    apply_positions,
    ensure_ordered_ids,
    next_position,
)
from core.services.ownership import lock_owner_row
from core.views.base import OwnerScopedModelViewSet
from notes.filters import NoteFilterSet, SharedNoteFilterSet
from notes.models.folder import Folder
from notes.models.note import Note
from notes.models.style import NoteStyle, NoteStyleBinding
from notes.serializers import (
    FolderMoveSerializer,
    FolderSerializer,
    NoteConflictSerializer,
    NoteDetailSerializer,
    NoteMoveSerializer,
    NoteSerializer,
    NoteStyleGlobalBindSerializer,
    NoteStyleSerializer,
    PluginConfigBulkUpdateSerializer,
    PluginConfigQuerySerializer,
    PluginConfigSerializer,
    SharedAuthorNoteSerializer,
    SharedAuthorSummarySerializer,
    SharedFolderNodeSerializer,
    SharedNoteCopySerializer,
    SharedNoteDetailSerializer,
    SharedNoteFolderIndexSerializer,
    SharedNoteIndexSerializer,
    SharedNoteListSerializer,
)
from notes.services.folder import validate_folder_parent
from notes.services.style import (
    clear_scope_bindings,
    inject_styles_into_markdown,
    resolve_note_styles,
)
from notes.services.visibility import (
    public_folder_paths,
    public_note_queryset,
    visible_shared_queryset,
)
from plugins.models.plugin import SCOPE_TYPE_NOTE, SCOPE_TYPE_USER, PluginConfig

if TYPE_CHECKING:
    from django.db.models import QuerySet
    from rest_framework.request import Request
    from rest_framework.serializers import BaseSerializer

# 复制共享笔记时追加的标题后缀与模型标题长度上限，保证复制结果不超长。
SHARED_COPY_SUFFIX = " 副本"
NOTE_TITLE_MAX_LENGTH = 200
SHARED_COPY_TITLE_LIMIT = NOTE_TITLE_MAX_LENGTH - len(SHARED_COPY_SUFFIX)

# 笔记移动到目标文件夹时的三条校验文案：实体名换成「笔记」。
NOTE_MOVE_MESSAGES = OrderingMessages(
    duplicate="ordered_ids 中不能包含重复的笔记 ID。",
    foreign="ordered_ids 中存在不属于当前用户的笔记 ID。",
    incomplete="ordered_ids 必须包含目标文件夹下的全部笔记。",
)

# 文件夹移动到目标父级时的三条校验文案：实体名换成「文件夹」。
FOLDER_MOVE_MESSAGES = OrderingMessages(
    duplicate="ordered_ids 中不能包含重复的文件夹 ID。",
    foreign="ordered_ids 中存在不属于当前用户的文件夹 ID。",
    incomplete="ordered_ids 必须包含目标父级下的全部文件夹。",
)

# 目标文件夹归属与防环校验的错误文案：与各自的序列化器字段错误逐字一致。
NOTE_MOVE_FOLDER_ERROR = "只能把笔记放到当前用户自己的文件夹下。"
FOLDER_MOVE_PARENT_ERROR = "只能把文件夹挂到当前用户自己的文件夹下。"


def _note_target_group_ids(
    moved: Note,
    folder_id: int | None,
    notes: dict[int, Note],
) -> set[int]:
    """返回笔记移动动作目标文件夹分组的主键集合。

    ``notes`` 是当前用户的全部笔记（按主键索引）。目标组由「已位于目标文件夹的
    笔记」加上「被移动的笔记」构成，目标文件夹为空即根目录分组，与前端按文件夹
    展开的列表排序范围一致。
    """
    return {
        note.pk for note in notes.values() if note.pk == moved.pk or note.folder_id == folder_id
    }


def _folder_target_group_ids(
    moved: Folder,
    parent_id: int | None,
    folders: dict[int, Folder],
) -> set[int]:
    """返回文件夹移动动作目标父级下同级分组的主键集合。

    ``folders`` 是当前用户的全部文件夹（按主键索引）。目标组由「已位于目标
    父级的文件夹」加上「被移动的文件夹」构成，目标父级为空即根级分组。
    """
    return {
        folder.pk
        for folder in folders.values()
        if folder.pk == moved.pk or folder.parent_id == parent_id
    }


# 文件夹六个操作的接口说明：列表强调扁平结构与默认排序，写入强调防环与只读字段，
# 删除强调「不级联」的策略差异；三者的共通开头保持一致，便于前端对照。
FOLDER_LIST_DESCRIPTION = (
    "文件夹的增删改查视图集。\n"
    "\n"
    "查询集始终按当前登录用户过滤，访问他人文件夹在取对象阶段即返回 404；\n"
    "列表返回扁平的文件夹数组（含 ``parent_id`` 与 ``position``），默认按\n"
    "``position`` 升序，层级关系由前端按 ``parent_id`` 自行组树。"
)
FOLDER_WRITE_DESCRIPTION = (
    "文件夹的增删改查视图集。\n"
    "\n"
    "查询集始终按当前登录用户过滤，访问他人文件夹在取对象阶段即返回 404；\n"
    "``parent_id`` 可空，为空表示根级文件夹，非空时必须指向当前用户自己的文件夹，\n"
    "且不能指向自身或自身的任意后代，违反时错误定位到 ``parent_id``。\n"
    "``is_public`` 可局部更新切换公开状态，公开采用递归语义：为真时该文件夹及其\n"
    "全部子孙文件夹下的笔记都会对其他已登录用户只读可见，判定实时进行。\n"
    "``style_ids`` 是文件夹自身样式绑定的完整快照（可多份，``[]`` 表示清空，\n"
    "未传不改动），只能引用当前用户自己的样式模板；响应同样返回该列表。\n"
    "``position`` 与时间戳由服务端维护，客户端传入一律忽略；新建时追加到同级末尾，\n"
    "同级内整体重排与跨父级移动走 ``move`` 动作。"
)
FOLDER_DESTROY_DESCRIPTION = (
    "文件夹的增删改查视图集。\n"
    "\n"
    "删除不级联：被删文件夹的直接子文件夹上移到被删文件夹的父级（``parent_id``\n"
    "改指祖父；被删文件夹本身在根级时，子文件夹一并成为根级），该文件夹下的\n"
    "笔记 ``folder_id`` 置空（移入根目录），笔记数据本身不删除。"
)

# 笔记五个操作的接口说明：列表强调索引搜索，写入强调服务端生成的 ``content_text``，
# 详情强调就近覆盖后的 ``resolved_plugins``。
NOTE_LIST_DESCRIPTION = (
    "笔记的增删改查视图集。\n"
    "\n"
    "查询集始终按当前登录用户过滤，访问他人笔记在取对象阶段即返回 404；\n"
    "列表默认按 ``position`` 升序，即前端拖拽后的手工顺序，关键字搜索走服务端\n"
    "生成的 ``content_text``，因此不需要对 Markdown 源做全文扫描。列表项不返回\n"
    "``resolved_plugins``，只有详情接口才附带四个作用域解析后的插件开关。"
)
NOTE_CREATE_DESCRIPTION = (
    "笔记的增删改查视图集。\n"
    "\n"
    "查询集始终按当前登录用户过滤，访问他人笔记在取对象阶段即返回 404；\n"
    "请求体只接收 ``title``、``content_md``、``folder_id``、``is_public`` 与\n"
    "``style_ids``，``title`` 必填，``content_md`` 可为空或省略，允许先创建仅含\n"
    "标题的空笔记；``folder_id`` 可空，为空表示笔记位于根目录；``is_public``\n"
    "默认 false，所属文件夹或祖先文件夹公开时笔记也会对他人只读可见；\n"
    "``style_ids`` 是笔记自身样式绑定的完整快照（可多份，只能引用当前用户的样式）。\n"
    "新建时 ``position`` 追加到目标文件夹末尾，``content_text``、``position``\n"
    "与时间戳由服务端生成，客户端传入一律忽略。"
)
NOTE_RETRIEVE_DESCRIPTION = (
    "笔记的增删改查视图集。\n"
    "\n"
    "查询集始终按当前登录用户过滤，访问他人笔记在取对象阶段即返回 404；\n"
    "详情在列表字段之外额外返回 ``resolved_plugins``（按就近覆盖规则解析后的\n"
    "最终插件开关字典）与 ``resolved_styles``（按「笔记 → 最近祖先文件夹 →\n"
    "用户全局」解析出的生效样式模板数组，可能多份）；``is_public`` 表示笔记\n"
    "自身是否公开，所属祖先文件夹公开时笔记同样会对其他已登录用户只读可见。"
)
NOTE_PARTIAL_UPDATE_DESCRIPTION = (
    "笔记的增删改查视图集。\n"
    "\n"
    "查询集始终按当前登录用户过滤，访问他人笔记在取对象阶段即返回 404；\n"
    "局部更新只写 ``title``、``content_md``、``folder_id``、``is_public`` 与\n"
    "``style_ids``，``content_text`` 由服务端按新的 Markdown 源重新提取，客户端\n"
    "传入一律忽略；``is_public`` 在线切换笔记的公开状态，未传时保持原值；\n"
    "``style_ids`` 以完整快照覆盖笔记自身的样式绑定（``[]`` 清空，未传不改动）。\n"
    "``version`` 是响应中的只读版本号，新建时为 0；可选传 ``expected_version``\n"
    "做乐观锁校验，与当前版本一致时更新并把 ``version`` 递增，不一致时返回 409\n"
    "并在响应体附带服务端当前 ``current_version``；省略 ``expected_version``\n"
    "保持旧调用语义，不校验也不改变版本号。"
)
NOTE_DESTROY_DESCRIPTION = (
    "笔记的增删改查视图集。\n"
    "\n"
    "查询集始终按当前登录用户过滤，访问他人笔记在取对象阶段即返回 404；\n"
    "删除只移除笔记本身，不影响所属文件夹。"
)


@extend_schema_view(
    list=extend_schema(
        summary="列出文件夹",
        description=FOLDER_LIST_DESCRIPTION,
        responses=OpenApiResponse(
            response=FolderSerializer(many=True),
            description="分页返回当前用户的文件夹列表。",
        ),
    ),
    create=extend_schema(
        summary="新建文件夹",
        description=FOLDER_WRITE_DESCRIPTION,
        responses=OpenApiResponse(
            response=FolderSerializer,
            description="返回新建的文件夹。",
        ),
    ),
    retrieve=extend_schema(
        summary="获取文件夹详情",
        description=FOLDER_WRITE_DESCRIPTION,
        responses=OpenApiResponse(
            response=FolderSerializer,
            description="返回指定文件夹。",
        ),
    ),
    partial_update=extend_schema(
        summary="局部更新文件夹",
        description=FOLDER_WRITE_DESCRIPTION,
        responses=OpenApiResponse(
            response=FolderSerializer,
            description="返回更新后的文件夹。",
        ),
    ),
    destroy=extend_schema(
        summary="删除文件夹",
        description=FOLDER_DESTROY_DESCRIPTION,
        responses={
            204: OpenApiResponse(
                response=None,
                description="文件夹已删除，子文件夹上移一级，原文件夹下的笔记移入根目录。",
            ),
        },
    ),
)
class FolderViewSet(OwnerScopedModelViewSet[Folder]):
    """文件夹的增删改查视图集。

    查询集始终按当前登录用户过滤，访问他人文件夹在取对象阶段即返回 404；
    ``parent_id`` 可空，为空表示根级文件夹，非空时必须指向当前用户自己的文件夹，
    且不能指向自身或自身的任意后代，违反时错误定位到 ``parent_id``。
    ``position`` 与时间戳由服务端维护，客户端传入一律忽略。
    """

    serializer_class = FolderSerializer
    # 归属过滤由基类统一追加；排序固定为同级手工位置，无需筛选与排序参数，故显式清空过滤链。
    queryset = Folder.objects.order_by("position")
    filter_backends = ()
    # 契约只提供局部更新：整体替换文件夹会让漏传的 ``parent_id`` 在多层级结构里
    # 产生难以预期的移动，故不开放 PUT。
    http_method_names = ("get", "post", "patch", "delete", "head", "options")

    def perform_create(self, serializer: BaseSerializer[Folder]) -> None:
        """落库时归属当前用户，并把新文件夹追加到同级末尾。"""
        owner = self.owner
        parent: Folder | None = cast(
            "Folder | None",
            serializer.validated_data.get("parent"),
        )
        queryset = Folder.objects.filter(owner=owner, parent=parent)
        with transaction.atomic():
            lock_owner_row(owner)
            serializer.save(owner=owner, position=next_position(queryset))

    @extend_schema(
        summary="移动文件夹到目标父级",
        request=FolderMoveSerializer,
        responses=OpenApiResponse(
            response=FolderSerializer(many=True),
            description="返回移动后的目标父级同级文件夹列表。",
        ),
    )
    @action(detail=True, methods=["post"], url_path="move")
    def move(self, request: Request, pk: str | None = None) -> Response:  # noqa: ARG002 - pk 由路由注入
        """把文件夹移动到目标父级，并按 ``ordered_ids`` 重写目标同级组内的顺序。

        排序范围是「目标父级下的全部同级文件夹（含被移动的文件夹）」；父级为空
        表示移到根级。所有校验在事务内完成后才写入：``parent_id`` 必须属于当前
        用户且不能指向自身或自身的任意后代，``ordered_ids`` 不得重复、必须全部
        属于当前用户，并且必须恰好是目标组的全部主键；任一条不满足都返回 400，
        且数据库不留任何改动。
        """
        # 文件夹获取走 ``get_queryset``，他人文件夹在此即 404，后续不产生任何写入。
        moved = self.get_object()
        owner = self.owner
        payload = FolderMoveSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        parent: Folder | None = payload.validated_data.get("parent")
        ordered_ids: list[int] = payload.validated_data["ordered_ids"]
        if parent is not None and parent.owner_id != owner.pk:
            raise serializers.ValidationError({"parent_id": [FOLDER_MOVE_PARENT_ERROR]})
        try:
            validate_folder_parent(parent, current=moved)
        except serializers.ValidationError as exc:
            raise serializers.ValidationError({"parent_id": exc.detail}) from exc
        parent_id = None if parent is None else parent.pk

        with transaction.atomic():
            lock_owner_row(owner)
            folders = {folder.pk: folder for folder in Folder.objects.filter(owner=owner)}
            target = folders[moved.pk]
            ensure_ordered_ids(
                ordered_ids,
                folders,
                FOLDER_MOVE_MESSAGES,
                expected_ids=_folder_target_group_ids(target, parent_id, folders),
            )
            target.parent_id = parent_id
            ordered = apply_positions(
                folders.values(),
                ordered_ids,
                manager=Folder.objects,
                update_fields=("position", "parent"),
            )

        return Response(self.get_serializer(ordered, many=True).data)


@extend_schema_view(
    list=extend_schema(
        summary="列出笔记",
        description=NOTE_LIST_DESCRIPTION,
        responses=OpenApiResponse(
            response=NoteSerializer(many=True),
            description="分页返回当前用户的笔记列表。",
        ),
    ),
    create=extend_schema(
        summary="新建笔记",
        description=NOTE_CREATE_DESCRIPTION,
        responses=OpenApiResponse(
            response=NoteSerializer,
            description="返回新建的笔记。",
        ),
    ),
    retrieve=extend_schema(
        summary="获取笔记详情",
        description=NOTE_RETRIEVE_DESCRIPTION,
        responses=OpenApiResponse(
            response=NoteDetailSerializer,
            description="返回指定笔记。",
        ),
    ),
    partial_update=extend_schema(
        summary="局部更新笔记",
        description=NOTE_PARTIAL_UPDATE_DESCRIPTION,
        # 写入结构与列表一致：``resolved_plugins`` 由服务端派生，不进入请求体。
        request=NoteSerializer,
        responses={
            200: OpenApiResponse(
                response=NoteDetailSerializer,
                description="返回更新后的笔记。",
            ),
            409: OpenApiResponse(
                response=NoteConflictSerializer,
                description="笔记版本冲突，返回服务端当前版本号。",
            ),
        },
    ),
    destroy=extend_schema(
        summary="删除笔记",
        description=NOTE_DESTROY_DESCRIPTION,
        responses={
            204: OpenApiResponse(
                response=None,
                description="笔记已删除。",
            ),
        },
    ),
)
class NoteViewSet(OwnerScopedModelViewSet[Note]):
    """笔记的增删改查视图集，附带跨文件夹的移动动作。

    查询集始终按当前登录用户过滤，访问他人笔记在取对象阶段即返回 404；
    列表默认按 ``position`` 升序，``folder`` 与 ``search`` 两个查询参数分别按
    文件夹与搜索索引文本筛选。``position`` 是「用户 + 文件夹」组内的手工顺序，
    新建时追加到目标文件夹末尾，移动时按 ``ordered_ids`` 整体重排。
    详情与局部更新额外返回插件开关的解析结果。
    """

    serializer_class = NoteSerializer
    # 归属过滤由基类统一追加，这里用 all() 提供模型信息供 schema 生成推导。
    queryset = Note.objects.all()
    filterset_class = NoteFilterSet
    # 关键字搜索走过滤器里的 ``search``（标题 + 纯文本索引）：显式去掉 DRF 的
    # SearchFilter，避免同名参数被它覆盖成「搜索关键词」的通用说明。
    filter_backends = (DjangoFilterBackend, OrderingFilter)
    # 显式白名单：只允许按这四个字段排序，避免客户端借助任意字段探测内部结构。
    ordering_fields = ("position", "updated_at", "created_at", "title")
    ordering = ("position",)
    # 契约只提供局部更新：Markdown 源较长，整体替换容易把未加载的字段误清空。
    http_method_names = ("get", "post", "patch", "delete", "head", "options")

    def get_serializer_class(self) -> type[BaseSerializer[Note]]:
        """详情与局部更新返回带插件解析结果的序列化器，其余操作使用列表字段。"""
        if self.action in {"retrieve", "partial_update"}:
            return NoteDetailSerializer
        return NoteSerializer

    def perform_create(self, serializer: BaseSerializer[Note]) -> None:
        """落库时归属当前用户，并把新笔记追加到目标文件夹的末尾。"""
        owner = self.owner
        folder: Folder | None = cast(
            "Folder | None",
            serializer.validated_data.get("folder"),
        )
        queryset = Note.objects.filter(owner=owner, folder=folder)
        with transaction.atomic():
            lock_owner_row(owner)
            serializer.save(owner=owner, position=next_position(queryset))

    def perform_destroy(self, instance: Note) -> None:
        """删除笔记时一并清理其作用域的样式绑定，避免留下悬挂绑定。"""
        with transaction.atomic():
            clear_scope_bindings(SCOPE_TYPE_NOTE, [instance.pk])
            super().perform_destroy(instance)

    @extend_schema(
        summary="移动笔记到目标文件夹",
        request=NoteMoveSerializer,
        responses=OpenApiResponse(
            response=NoteSerializer(many=True),
            description="返回移动后的目标文件夹笔记列表。",
        ),
    )
    @action(detail=True, methods=["post"], url_path="move")
    def move(self, request: Request, pk: str | None = None) -> Response:  # noqa: ARG002 - pk 由路由注入
        """把笔记移动到目标文件夹，并按 ``ordered_ids`` 重写目标组内的顺序。

        排序范围是「目标文件夹下的全部笔记（含被移动的笔记）」；``folder_id``
        为空表示移到根目录。所有校验在事务内完成后才写入：``folder_id`` 必须
        属于当前用户，``ordered_ids`` 不得重复、必须全部属于当前用户，并且必须
        恰好是目标组的全部主键；任一条不满足都返回 400，且数据库不留任何改动。
        """
        # 笔记获取走 ``get_queryset``，他人笔记在此即 404，后续不产生任何写入。
        moved = self.get_object()
        owner = self.owner
        payload = NoteMoveSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        folder: Folder | None = payload.validated_data.get("folder")
        ordered_ids: list[int] = payload.validated_data["ordered_ids"]
        if folder is not None and folder.owner_id != owner.pk:
            raise serializers.ValidationError({"folder_id": [NOTE_MOVE_FOLDER_ERROR]})
        folder_id = None if folder is None else folder.pk

        with transaction.atomic():
            lock_owner_row(owner)
            notes = {note.pk: note for note in Note.objects.filter(owner=owner)}
            target = notes[moved.pk]
            ensure_ordered_ids(
                ordered_ids,
                notes,
                NOTE_MOVE_MESSAGES,
                expected_ids=_note_target_group_ids(target, folder_id, notes),
            )
            target.folder_id = folder_id
            ordered = apply_positions(
                notes.values(),
                ordered_ids,
                manager=Note.objects,
                update_fields=("position", "folder"),
            )

        return Response(self.get_serializer(ordered, many=True).data)


SHARED_LIST_DESCRIPTION = (
    "共享笔记只读列表。\n"
    "\n"
    "返回对当前用户可见的公开笔记，按主键升序分页；包含当前用户自己公开的笔记\n"
    "（含所属文件夹公开而继承可见的笔记），不包含任何人的私有笔记。\n"
    "公开可见包括笔记自身公开，或所属文件夹及其任意祖先文件夹公开。\n"
    "支持按 ``author``（用户名精确）、``title``（标题模糊）与 ``search``\n"
    "（标题与搜索索引文本模糊）过滤；列表项不含正文源、作者的文件夹与排序位置。"
)
SHARED_RETRIEVE_DESCRIPTION = (
    "共享笔记只读详情。\n"
    "\n"
    "返回正文源、按作者插件配置解析后的 ``resolved_plugins`` 与按作者样式\n"
    "绑定解析后的 ``resolved_styles``（仅 CSS 文本数组，不暴露样式主键与名称），\n"
    "不暴露作者的 ``folder_id`` 与 ``position``；作者本人也可经此路径读取\n"
    "自己的笔记。其他用户访问私有笔记或不可见的记录一律返回 404。"
)
SHARED_COPY_DESCRIPTION = (
    "把其他用户的公开笔记复制为当前用户自己的笔记。\n"
    "\n"
    "``content_md`` 原文复制、不重解析正文引用；若源笔记按作者样式绑定解析出\n"
    "生效样式，则把对应 CSS 以 ``<style>`` 块追加到副本正文末尾，不改动当前\n"
    "用户的样式模板与绑定。服务端重算 ``content_text`` 与 ``position``；标题追加\n"
    "「副本」后缀；可选 ``folder_id`` 必须是当前用户自己的文件夹。自己的笔记、\n"
    "非公开笔记或不可见记录返回 404。"
)
SHARED_INDEX_DESCRIPTION = (
    "共享标题只读索引。\n"
    "\n"
    "返回「非当前用户所有且对当前用户可见」的公开笔记精简条目\n"
    "（``id`` / ``username`` / ``title``），供前端解析 ``[[@用户名/标题]]``\n"
    "跨用户引用；不包含正文，不分页；作者自己的笔记不在结果内。"
)
SHARED_FOLDERS_DESCRIPTION = (
    "共享路径只读索引。\n"
    "\n"
    "返回「非当前用户所有且对当前用户可见」的公开笔记精简条目\n"
    "（``id`` / ``title`` / ``username`` / ``folder_path``），供前端解析\n"
    "``[[@用户名/文件夹/标题]]`` 路径引用；不分页，作者自己的笔记不在结果内。\n"
    "``folder_path`` 为从根到所属文件夹的名称数组：根目录笔记为空数组；\n"
    "所属文件夹链没有任何公开文件夹（或异常环、文件夹缺失）时为 ``null``，\n"
    "不向其他用户泄露私有文件夹名。"
)
SHARED_AUTHORS_DESCRIPTION = (
    "共享目录用户层只读接口。\n"
    "\n"
    "返回存在公开笔记的作者摘要（``id`` / ``username`` / ``note_count``），\n"
    "含当前用户自己的公开笔记，供前端渲染「我的」标记；不分页，按用户名升序。"
)
SHARED_AUTHOR_FOLDERS_DESCRIPTION = (
    "共享目录文件夹层只读接口。\n"
    "\n"
    "按作者公开笔记的公开文件夹路径汇总文件夹节点（``path`` / ``note_count``），\n"
    "分页返回；根目录笔记与所属文件夹链没有公开文件夹的笔记统一归入未分组桶\n"
    "（``path`` 为 ``null``），固定排在文件夹节点之后，不泄露私有文件夹名。"
)
SHARED_AUTHOR_NOTES_DESCRIPTION = (
    "共享目录笔记层只读接口。\n"
    "\n"
    "按 ``folder`` 查询参数返回某作者在对应节点下的公开笔记轻量条目，分页返回。\n"
    "``folder`` 取 ``ungrouped`` 表示未分组桶，或取 JSON 字符串数组表示公开\n"
    "文件夹路径；``folder_path`` 语义与共享路径索引一致，不泄露私有文件夹名。"
)
SHARED_FOLDER_PARAM_DESCRIPTION = (
    "目标文件夹节点：``ungrouped`` 表示未分组桶，其余为 JSON 字符串数组形式的\n"
    '公开文件夹路径（如 ``["工作","周报"]``）。'
)
# 共享目录动作的三条错误文案：作者不存在与 folder 参数非法。
SHARED_AUTHOR_NOT_FOUND = "用户不存在。"
SHARED_FOLDER_PARAM_ERROR = "folder 参数必须是 ungrouped 或 JSON 字符串数组。"
SHARED_UNGROUPED_PARAM = "ungrouped"


def _author_public_notes(username: str) -> QuerySet[Note] | None:
    """返回某作者对当前用户可见的公开笔记；用户名不存在时返回 ``None``。"""
    if not User.objects.filter(username=username).exists():
        return None
    return public_note_queryset().filter(owner__username=username).order_by("position", "pk")


def _shared_folder_nodes(paths: dict[int, list[str] | None]) -> list[dict[str, object]]:
    """把笔记公开路径映射汇总成文件夹节点列表，未分组桶固定排在最后。"""
    counts: dict[tuple[str, ...], int] = {}
    ungrouped = 0
    for path in paths.values():
        if path:
            key = tuple(path)
            counts[key] = counts.get(key, 0) + 1
        else:
            ungrouped += 1
    nodes: list[dict[str, object]] = [
        {"path": list(key), "note_count": count} for key, count in sorted(counts.items())
    ]
    if ungrouped:
        nodes.append({"path": None, "note_count": ungrouped})
    return nodes


def _parse_shared_folder_param(raw: str | None) -> tuple[bool, list[str] | None]:
    """解析 ``folder`` 查询参数，返回「是否有效」与目标路径。

    目标路径为 ``None`` 表示未分组桶；缺省或格式非法时有效标记为 ``False``。
    """
    if raw is None:
        return False, None
    if raw == SHARED_UNGROUPED_PARAM:
        return True, None
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return False, None
    if not isinstance(parsed, list) or not all(isinstance(item, str) for item in parsed):
        return False, None
    return True, cast("list[str]", parsed)


def _note_in_shared_folder(path: list[str] | None, target: list[str] | None) -> bool:
    """判定笔记公开路径是否属于目标节点：``None`` 目标表示未分组桶。"""
    if target is None:
        return not path
    return path == target


@extend_schema_view(
    list=extend_schema(
        summary="列出共享笔记",
        description=SHARED_LIST_DESCRIPTION,
        responses=OpenApiResponse(
            response=SharedNoteListSerializer(many=True),
            description="分页返回对当前用户可见的公开笔记列表。",
        ),
    ),
    retrieve=extend_schema(
        summary="获取共享笔记详情",
        description=SHARED_RETRIEVE_DESCRIPTION,
        responses=OpenApiResponse(
            response=SharedNoteDetailSerializer,
            description="返回共享笔记的只读详情。",
        ),
    ),
)
class SharedNoteViewSet(viewsets.ReadOnlyModelViewSet[Note]):
    """共享笔记只读视图集，附带复制为我的笔记动作。

    列表使用全部公开笔记（含自己公开的笔记，供前端渲染「我的」标记）；索引、
    路径与复制只返回其他用户公开可见的笔记；详情额外允许作者读取自己的笔记；
    复制结果归属当前用户并落到其文件夹。
    """

    queryset = Note.objects.all()
    filterset_class = SharedNoteFilterSet
    filter_backends = (DjangoFilterBackend,)
    # 只读视图集叠加复制 POST 动作，不开放写入与删除。
    http_method_names = ("get", "post", "head", "options")

    def get_queryset(self) -> QuerySet[Note]:
        """按动作区分可见范围：列表含自己公开的笔记，复制与索引仅他人笔记。"""
        user = cast("User", self.request.user)
        if self.action == "list":
            return public_note_queryset()
        if self.action in {"index", "folders", "copy"}:
            return visible_shared_queryset(user)
        visible_ids = visible_shared_queryset(user).values("pk")
        return Note.objects.filter(Q(owner=user) | Q(pk__in=visible_ids))

    def get_serializer_class(self) -> type[BaseSerializer[Note]]:
        """列表、索引、路径与详情使用不同字段集，写入动作复用详情序列化器供 schema 推导。"""
        if self.action == "list":
            return SharedNoteListSerializer
        if self.action == "index":
            return SharedNoteIndexSerializer
        if self.action == "folders":
            return SharedNoteFolderIndexSerializer
        return SharedNoteDetailSerializer

    @extend_schema(
        summary="列出共享标题索引",
        description=SHARED_INDEX_DESCRIPTION,
        responses=OpenApiResponse(
            response=SharedNoteIndexSerializer(many=True),
            description="返回对当前用户可见的公开笔记精简索引数组。",
        ),
    )
    @action(detail=False, methods=["get"], url_path="index", pagination_class=None)
    def index(self, request: Request) -> Response:  # noqa: ARG002 - 保持 DRF 动作签名
        """返回当前用户可见公开笔记的标题索引，供前端解析跨用户引用。"""
        rows = self.get_queryset().order_by("pk")
        return Response(self.get_serializer(rows, many=True).data)

    @extend_schema(
        summary="列出共享路径索引",
        description=SHARED_FOLDERS_DESCRIPTION,
        responses=OpenApiResponse(
            response=SharedNoteFolderIndexSerializer(many=True),
            description="返回对当前用户可见的公开笔记路径精简索引数组。",
        ),
    )
    @action(detail=False, methods=["get"], url_path="folders", pagination_class=None)
    def folders(self, request: Request) -> Response:  # noqa: ARG002 - 保持 DRF 动作签名
        """返回当前用户可见公开笔记的公开文件夹路径索引，供前端解析路径引用。"""
        rows = list(self.get_queryset().order_by("pk"))
        folder_paths = public_folder_paths(rows)
        serializer = self.get_serializer(
            rows,
            many=True,
            context={"folder_paths": folder_paths},
        )
        return Response(serializer.data)

    @extend_schema(
        summary="列出共享目录作者层",
        description=SHARED_AUTHORS_DESCRIPTION,
        responses=OpenApiResponse(
            response=SharedAuthorSummarySerializer(many=True),
            description="返回存在公开笔记的作者摘要数组（含当前用户自己）。",
        ),
    )
    @action(detail=False, methods=["get"], url_path="authors", pagination_class=None)
    def authors(self, request: Request) -> Response:  # noqa: ARG002 - 保持 DRF 动作签名
        """返回共享目录用户层：每个有公开笔记的作者及其可见笔记数量。"""
        rows = (
            public_note_queryset()
            .values("owner_id", "owner__username")
            .annotate(note_count=Count("pk"))
            .order_by("owner__username")
        )
        data = [
            {
                "id": row["owner_id"],
                "username": row["owner__username"],
                "note_count": row["note_count"],
            }
            for row in rows
        ]
        return Response(SharedAuthorSummarySerializer(data, many=True).data)

    @extend_schema(
        summary="列出某作者的共享文件夹节点",
        description=SHARED_AUTHOR_FOLDERS_DESCRIPTION,
        parameters=[
            OpenApiParameter(
                "username",
                str,
                OpenApiParameter.PATH,
                description="作者用户名。",
            )
        ],
        responses={
            200: OpenApiResponse(
                response=SharedFolderNodeSerializer(many=True),
                description="分页返回该作者可见的公开文件夹节点数组。",
            ),
            404: OpenApiResponse(description="作者不存在。"),
        },
    )
    @action(detail=False, methods=["get"], url_path=r"authors/(?P<username>[^/]+)/folders")
    def author_folders(self, request: Request, username: str = "") -> Response:  # noqa: ARG002
        """返回某作者可见公开笔记派生出的文件夹节点（含未分组桶）。"""
        notes = _author_public_notes(username)
        if notes is None:
            return Response({"detail": SHARED_AUTHOR_NOT_FOUND}, status=404)
        nodes = _shared_folder_nodes(public_folder_paths(notes))
        page = cast("list[Any]", self.paginate_queryset(nodes))
        return self.get_paginated_response(SharedFolderNodeSerializer(page, many=True).data)

    @extend_schema(
        summary="列出某作者某节点下的共享笔记",
        description=SHARED_AUTHOR_NOTES_DESCRIPTION,
        parameters=[
            OpenApiParameter(
                "username",
                str,
                OpenApiParameter.PATH,
                description="作者用户名。",
            ),
            OpenApiParameter(
                "folder",
                str,
                OpenApiParameter.QUERY,
                description=SHARED_FOLDER_PARAM_DESCRIPTION,
                required=True,
            ),
        ],
        responses={
            200: OpenApiResponse(
                response=SharedAuthorNoteSerializer(many=True),
                description="分页返回该作者对应节点下的公开笔记数组。",
            ),
            400: OpenApiResponse(description="folder 参数非法。"),
            404: OpenApiResponse(description="作者不存在。"),
        },
    )
    @action(detail=False, methods=["get"], url_path=r"authors/(?P<username>[^/]+)/notes")
    def author_notes(self, request: Request, username: str = "") -> Response:
        """返回某作者对应文件夹节点下的公开笔记分页列表。"""
        notes = _author_public_notes(username)
        if notes is None:
            return Response({"detail": SHARED_AUTHOR_NOT_FOUND}, status=404)
        valid, target = _parse_shared_folder_param(request.query_params.get("folder"))
        if not valid:
            return Response({"detail": SHARED_FOLDER_PARAM_ERROR}, status=400)
        author_notes = list(notes)
        paths = public_folder_paths(author_notes)
        matched_ids = [
            note.pk for note in author_notes if _note_in_shared_folder(paths[note.pk], target)
        ]
        queryset = Note.objects.filter(pk__in=matched_ids).order_by("position", "pk")
        page = cast("QuerySet[Note]", self.paginate_queryset(queryset))
        serializer = SharedAuthorNoteSerializer(
            page,
            many=True,
            context={"folder_paths": paths},
        )
        return self.get_paginated_response(serializer.data)

    @extend_schema(
        summary="复制共享笔记为我的笔记",
        request=SharedNoteCopySerializer,
        responses={
            201: OpenApiResponse(
                response=NoteSerializer,
                description="返回新建的自己的笔记。",
            ),
        },
    )
    @action(detail=True, methods=["post"], url_path="copy")
    def copy(self, request: Request, pk: str | None = None) -> Response:  # noqa: ARG002 - pk 由路由注入
        """把其他用户公开可见的笔记复制成当前用户的笔记。

        目标文件夹可选且必须是当前用户自己的文件夹；源笔记的 Markdown 源追加
        作者生效样式对应的 ``<style>`` 块后写入副本，搜索索引文本与排序位置由
        服务端重新计算；当前用户的样式模板与绑定不做改动。
        """
        source = self.get_object()
        owner = cast("User", request.user)
        payload = SharedNoteCopySerializer(data=request.data, context={"request": request})
        payload.is_valid(raise_exception=True)
        folder: Folder | None = payload.validated_data.get("folder")
        copy_title = f"{source.title}{SHARED_COPY_SUFFIX}"
        if len(copy_title) > NOTE_TITLE_MAX_LENGTH:
            copy_title = f"{source.title[:SHARED_COPY_TITLE_LIMIT]}{SHARED_COPY_SUFFIX}"
        source_styles = resolve_note_styles(source.owner, source)
        copy_content = inject_styles_into_markdown(source.content_md, source_styles)
        note_input = NoteSerializer(
            data={
                "title": copy_title,
                "content_md": copy_content,
                "folder_id": folder.pk if folder is not None else None,
            },
            context={"request": request},
        )
        note_input.is_valid(raise_exception=True)
        with transaction.atomic():
            lock_owner_row(owner)
            queryset = Note.objects.filter(owner=owner, folder=folder)
            created = note_input.save(owner=owner, position=next_position(queryset))
        return Response(NoteSerializer(created).data, status=201)


# 样式模板六个操作的接口说明：列表强调不分页与全局绑定状态，写入强调名称唯一，
# 删除强调绑定随 CASCADE 清理，全局绑定动作强调多份可同时绑定。
NOTE_STYLE_LIST_DESCRIPTION = (
    "笔记样式模板的增删改查视图集。\n"
    "\n"
    "查询集始终按当前登录用户过滤，访问他人样式在取对象阶段即返回 404；\n"
    "样式模板是每用户独立的数据，其他用户不可见。条目数量与用户自建模板同量级，\n"
    "因此列表不分页，直接返回完整数组，默认按更新时间倒序；``is_global`` 表示该\n"
    "样式当前是否处于当前用户的全局绑定（可同时绑定多份，互不影响）。"
)
NOTE_STYLE_WRITE_DESCRIPTION = (
    "笔记样式模板的增删改查视图集。\n"
    "\n"
    "查询集始终按当前登录用户过滤，访问他人样式在取对象阶段即返回 404；\n"
    "``name`` 在同一用户下唯一，冲突时错误定位到 ``name``；``css`` 原样落库，\n"
    "不做后端校验或清洗，净化完全交给前端预览层；``is_global`` 只读，切换全局\n"
    "绑定请走 ``global-bind`` 动作。"
)
NOTE_STYLE_DESTROY_DESCRIPTION = (
    "笔记样式模板的增删改查视图集。\n"
    "\n"
    "删除样式模板时，全局 / 文件夹 / 笔记三级作用域上的绑定随外键级联一并清理，\n"
    "被绑定笔记与文件夹回退到上层来源或不再注入样式。"
)
NOTE_STYLE_GLOBAL_BIND_DESCRIPTION = (
    "切换样式模板是否处于当前用户的全局绑定。\n"
    "\n"
    "``bound=true`` 幂等新增用户作用域绑定，``bound=false`` 幂等删除该绑定；\n"
    "全局绑定允许同时绑定多份样式，操作某一分不影响其它样式的全局绑定状态，\n"
    "也不影响文件夹与笔记作用域的绑定。返回切换后的样式模板。"
)


@extend_schema_view(
    list=extend_schema(
        summary="列出样式模板",
        description=NOTE_STYLE_LIST_DESCRIPTION,
        responses=OpenApiResponse(
            response=NoteStyleSerializer(many=True),
            description="不分页返回当前用户的全部样式模板。",
        ),
    ),
    create=extend_schema(
        summary="新建样式模板",
        description=NOTE_STYLE_WRITE_DESCRIPTION,
        responses=OpenApiResponse(
            response=NoteStyleSerializer,
            description="返回新建的样式模板。",
        ),
    ),
    retrieve=extend_schema(
        summary="获取样式模板详情",
        description=NOTE_STYLE_WRITE_DESCRIPTION,
        responses=OpenApiResponse(
            response=NoteStyleSerializer,
            description="返回指定样式模板。",
        ),
    ),
    partial_update=extend_schema(
        summary="局部更新样式模板",
        description=NOTE_STYLE_WRITE_DESCRIPTION,
        responses=OpenApiResponse(
            response=NoteStyleSerializer,
            description="返回更新后的样式模板。",
        ),
    ),
    destroy=extend_schema(
        summary="删除样式模板",
        description=NOTE_STYLE_DESTROY_DESCRIPTION,
        responses={
            204: OpenApiResponse(
                response=None,
                description="样式模板已删除，其全部作用域绑定一并清理。",
            ),
        },
    ),
)
class NoteStyleViewSet(OwnerScopedModelViewSet[NoteStyle]):
    """样式模板的增删改查视图集，附带全局绑定切换动作。

    查询集始终按当前登录用户过滤；列表不分页、按更新时间倒序；全局绑定可同时
    绑定多份样式，删除样式时绑定随外键级联清理。
    """

    serializer_class = NoteStyleSerializer
    queryset = NoteStyle.objects.all()
    # 样式模板数量少，列表直接返回完整数组，与插件配置接口风格一致。
    pagination_class = None
    filter_backends = ()
    http_method_names = ("get", "post", "patch", "delete", "head", "options")

    @extend_schema(
        summary="切换样式模板的全局绑定",
        description=NOTE_STYLE_GLOBAL_BIND_DESCRIPTION,
        request=NoteStyleGlobalBindSerializer,
        responses=OpenApiResponse(
            response=NoteStyleSerializer,
            description="返回切换全局绑定后的样式模板。",
        ),
    )
    @action(detail=True, methods=["post"], url_path="global-bind")
    def global_bind(self, request: Request, pk: str | None = None) -> Response:  # noqa: ARG002 - pk 由路由注入
        """切换当前样式是否处于当前用户的全局绑定，幂等且不影响其它样式。"""
        style = self.get_object()
        payload = NoteStyleGlobalBindSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        bound: bool = payload.validated_data["bound"]
        owner = self.owner
        with transaction.atomic():
            if bound:
                NoteStyleBinding.objects.get_or_create(
                    owner=owner,
                    style=style,
                    scope_type=SCOPE_TYPE_USER,
                    scope_id=None,
                )
            else:
                NoteStyleBinding.objects.filter(
                    owner=owner,
                    style=style,
                    scope_type=SCOPE_TYPE_USER,
                    scope_id=None,
                ).delete()
        return Response(self.get_serializer(style).data)


# 插件配置是集合级读写：GET 支持三个可选过滤条件，PUT 按单作用域整体覆盖。
PLUGIN_CONFIG_LIST_DESCRIPTION = (
    "插件开关配置的读写视图集。\n"
    "\n"
    "只返回当前用户的配置，可按作用域类型、作用域主键与插件键过滤，三个条件都可选。\n"
    "条目数量与插件数同量级，因此不分页，直接返回完整数组；\n"
    "``scope_type=user`` 时 ``scope_id`` 为空，其余作用域为对应实体主键。"
)
PLUGIN_CONFIG_UPDATE_DESCRIPTION = (
    "插件开关配置的读写视图集。\n"
    "\n"
    "按「单个作用域」整作用域覆盖式写入：``configs`` 是该作用域的完整快照，\n"
    "服务端以它为准重写该作用域的插件开关，而不是与已有记录做增量合并；\n"
    "``state=inherit`` 表示不在本层覆盖，解析时沿用上层取值。\n"
    "返回该作用域更新后的完整配置数组。"
)


class PluginConfigView(APIView):
    """插件开关配置的集合级读写端点，仅提供列表与整作用域覆盖两种操作。

    配置天然以「作用域」为聚合单位：前端总是整块提交某个笔记/文件夹/用户下的
    开关快照，逐条增删改会留下半更新状态，因此不提供 detail 路由，改用集合级的
    PUT 做覆盖式写入。写入校验需要 ``Folder`` / ``Note`` 判断作用域归属，故本视图
    与序列化器随笔记域一同落在 ``notes``。
    """

    @extend_schema(
        tags=["plugin-configs"],
        # 集合级 GET 返回数组，固定为契约中的 ``plugin_configs_list``；
        # 否则 drf-spectacular 会按非模型视图推测成 ``retrieve``。
        operation_id="plugin_configs_list",
        summary="列出插件配置",
        description=PLUGIN_CONFIG_LIST_DESCRIPTION,
        parameters=[PluginConfigQuerySerializer],
        responses=OpenApiResponse(
            response=PluginConfigSerializer(many=True),
            description="返回当前用户的插件配置数组。",
        ),
    )
    def get(self, request: Request) -> Response:
        """按可选的作用域与插件键过滤当前用户的插件配置。

        三个过滤条件互相独立，缺省时不追加任何条件；排序固定为
        「作用域类型 + 作用域主键 + 插件键」，保证同一作用域的条目聚在一起。
        """
        query = PluginConfigQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        owner = cast("User", request.user)

        queryset = PluginConfig.objects.filter(owner=owner)
        for field in ("plugin_key", "scope_type", "scope_id"):
            value = query.validated_data.get(field)
            if value is not None:
                queryset = queryset.filter(**{field: value})
        rows = queryset.order_by("scope_type", "scope_id", "plugin_key")
        return Response(PluginConfigSerializer(rows, many=True).data)

    @extend_schema(
        tags=["plugin-configs"],
        summary="批量更新某个作用域的插件配置",
        description=PLUGIN_CONFIG_UPDATE_DESCRIPTION,
        request=PluginConfigBulkUpdateSerializer,
        responses=OpenApiResponse(
            response=PluginConfigSerializer(many=True),
            description="返回该作用域更新后的插件配置数组。",
        ),
    )
    def put(self, request: Request) -> Response:
        """按单个作用域覆盖式写入插件开关。

        ``configs`` 是该作用域的完整快照：先删除该作用域现有记录再批量写入，
        请求体里未出现的插件即回到「继承上层」；``state=inherit`` 的记录也会
        落库，用于显式表达「本层不覆盖」。
        """
        payload = PluginConfigBulkUpdateSerializer(
            data=request.data,
            context={"request": request},
        )
        payload.is_valid(raise_exception=True)
        owner = cast("User", request.user)
        scope_type: str = payload.validated_data["scope_type"]
        scope_id: int | None = payload.validated_data.get("scope_id")
        configs: list[dict[str, Any]] = payload.validated_data["configs"]

        with transaction.atomic():
            PluginConfig.objects.filter(
                owner=owner,
                scope_type=scope_type,
                scope_id=scope_id,
            ).delete()
            PluginConfig.objects.bulk_create(
                [
                    PluginConfig(
                        owner=owner,
                        plugin_key=item["plugin_key"],
                        scope_type=scope_type,
                        scope_id=scope_id,
                        state=item["state"],
                    )
                    for item in configs
                ],
            )
        rows = PluginConfig.objects.filter(
            owner=owner,
            scope_type=scope_type,
            scope_id=scope_id,
        ).order_by("plugin_key")
        return Response(PluginConfigSerializer(rows, many=True).data)
