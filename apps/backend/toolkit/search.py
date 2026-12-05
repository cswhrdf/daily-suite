"""全局搜索视图模块。

首页搜索框需要一次跨便签、待办、日程与笔记检索，并按类型分组返回，
前端据此分别渲染四个结果区块。本模块只做「按关键字抓取候选」：
关键字在选定字段上做 ``icontains`` 匹配，结果按最近更新时间倒序，
每组只返回前若干条用于展示，同时给出该类别的完整匹配总数，
让前端可以提示「还有更多结果」而不必把全部命中一次性传回。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any, cast

from django.db.models import Q
from drf_spectacular.utils import OpenApiParameter, OpenApiResponse, extend_schema
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from events.models.event import Event
from events.serializers import EventSerializer
from stickynotes.models.sticky_note import StickyNote
from stickynotes.serializers import StickyNoteSerializer
from todos.models.todo import Todo
from todos.serializers import TodoSerializer
from toolkit.models.note import Note
from toolkit.serializers import NoteSerializer

if TYPE_CHECKING:
    from django.contrib.auth.models import User
    from django.db.models import QuerySet
    from django.http import QueryDict
    from rest_framework.request import Request

# 允许搜索的类型白名单：取值与 ``types`` 参数逐字一致，也是响应分组键的来源。
STICKY_NOTE_TYPE = "sticky_note"
TODO_TYPE = "todo"
EVENT_TYPE = "event"
NOTE_TYPE = "note"
SEARCH_TYPES: tuple[str, ...] = (STICKY_NOTE_TYPE, TODO_TYPE, EVENT_TYPE, NOTE_TYPE)

# 每组最多返回的条数：搜索是「先看有没有」的入口，前端三个区块各展示一屏即可，
# 完整命中数由 ``total`` 给出，用户需要更多时再进入对应的业务列表页。
SEARCH_ITEMS_LIMIT = 20

# ``types`` 既支持逗号分隔也支持重复传参，故在 schema 里单独声明为字符串参数。
TYPES_PARAMETER = OpenApiParameter(
    name="types",
    type=str,
    location=OpenApiParameter.QUERY,
    required=False,
    description=(
        "限定搜索类型，逗号分隔或重复传参均可，可选 sticky_note、todo、event、note；"
        "缺省时四类全部搜索。"
    ),
)


class SearchQuerySerializer(serializers.Serializer[Any]):
    """全局搜索的查询参数：``q`` 为必填关键字，至少 2 个字符。

    单字符关键字几乎命中全部记录，既没有检索价值又会拖慢四张表的模糊匹配，
    因此下限设为 2 个字符；首尾空白在长度校验前已被裁掉，纯空格按空值处理。
    """

    q = serializers.CharField(
        min_length=2,
        max_length=100,
        help_text="搜索关键字，至少 2 个字符，在各类记录的主要文本字段上模糊匹配。",
        error_messages={
            "required": "请输入搜索关键字。",
            "blank": "搜索关键字不能为空。",
            "min_length": "搜索关键字至少 2 个字符。",
            "max_length": "搜索关键字最多 100 个字符。",
        },
    )


class StickyNoteSearchGroupSerializer(serializers.Serializer[Any]):
    """便签搜索结果分组。"""

    items = StickyNoteSerializer(many=True)
    total = serializers.IntegerField(help_text="便签的完整匹配总数，不受 items 上限影响。")


class TodoSearchGroupSerializer(serializers.Serializer[Any]):
    """待办搜索结果分组。"""

    items = TodoSerializer(many=True)
    total = serializers.IntegerField(help_text="待办的完整匹配总数，不受 items 上限影响。")


class EventSearchGroupSerializer(serializers.Serializer[Any]):
    """日程搜索结果分组。"""

    items = EventSerializer(many=True)
    total = serializers.IntegerField(help_text="日程的完整匹配总数，不受 items 上限影响。")


class NoteSearchGroupSerializer(serializers.Serializer[Any]):
    """笔记搜索结果分组。"""

    items = NoteSerializer(many=True)
    total = serializers.IntegerField(help_text="笔记的完整匹配总数，不受 items 上限影响。")


class SearchResponseSerializer(serializers.Serializer[Any]):
    """全局搜索响应：便签、待办、日程、笔记各一个分组。

    四个分组始终存在：未命中或未选中该类型时返回 ``items: []`` 与 ``total: 0``，
    前端无需判断分组是否存在。
    """

    sticky_notes = StickyNoteSearchGroupSerializer()
    todos = TodoSearchGroupSerializer()
    events = EventSearchGroupSerializer()
    notes = NoteSearchGroupSerializer()


def _parse_types(query_params: QueryDict) -> tuple[str, ...]:
    """解析 ``types`` 查询参数，返回去重后的类型序列。

    同时接受 ``types=todo,event`` 与重复的 ``types=todo&types=event`` 两种写法；
    空白项（空串或多余逗号）直接忽略，全部忽略时按「未限定类型」处理。
    出现白名单之外的取值时抛出中文校验错误，由视图统一转成 400。
    """
    raw_values: list[str] = query_params.getlist("types")
    if not raw_values:
        return SEARCH_TYPES
    requested = [part.strip() for raw in raw_values for part in raw.split(",")]
    selected = tuple(dict.fromkeys(part for part in requested if part))
    if not selected:
        return SEARCH_TYPES
    unknown = [part for part in selected if part not in SEARCH_TYPES]
    if unknown:
        msg = "类型不在允许范围内，仅支持 sticky_note、todo、event、note。"
        # 以列表形式包装，使响应结构与其它字段错误一致：``{"types": ["…"]}``。
        raise serializers.ValidationError({"types": [msg]})
    return selected


def _sticky_note_matches(owner: User, keyword: str) -> QuerySet[StickyNote]:
    """便签在标题与正文上匹配，最近更新的排在前面。

    搜索不做归档过滤：归档便签仍在库中，把它排除会让「我记得写过」的检索落空，
    是否归档由便签页面的分组展示负责。
    """
    return (
        StickyNote.objects.filter(owner=owner)
        .filter(Q(title__icontains=keyword) | Q(content__icontains=keyword))
        .order_by("-updated_at", "-pk")
    )


def _todo_matches(owner: User, keyword: str) -> QuerySet[Todo]:
    """待办在标题与描述上匹配，最近更新的排在前面。

    重复规则文本（``rrule``）属于实现细节而非用户可读内容，故不参与匹配。
    """
    return (
        Todo.objects.filter(owner=owner)
        .filter(Q(title__icontains=keyword) | Q(description__icontains=keyword))
        .order_by("-updated_at", "-pk")
    )


def _event_matches(owner: User, keyword: str) -> QuerySet[Event]:
    """日程在标题、描述与地点上匹配，最近更新的排在前面。

    地点是日程最常用的检索维度之一（如「哪个会议室」），
    与标题、描述一同纳入匹配范围。
    """
    return (
        Event.objects.filter(owner=owner)
        .filter(
            Q(title__icontains=keyword)
            | Q(description__icontains=keyword)
            | Q(location__icontains=keyword),
        )
        .order_by("-updated_at", "-pk")
    )


def _note_matches(owner: User, keyword: str) -> QuerySet[Note]:
    """笔记在标题与服务端生成的纯文本索引上匹配，最近更新的排在前面。

    Markdown 源不适合直接做模糊匹配（标记语法会淹没关键字），故只检索
    ``content_text``；索引文本在保存时由服务端从源文本重新提取，始终与源同步。
    """
    return (
        Note.objects.filter(owner=owner)
        .filter(Q(title__icontains=keyword) | Q(content_text__icontains=keyword))
        .order_by("-updated_at", "-pk")
    )


def _group_payload(
    queryset: QuerySet[Any],
    *,
    enabled: bool,
    prefetch: tuple[str, ...] = ("tags",),
) -> dict[str, Any]:
    """按类型组装搜索结果分组。

    未选中的类型直接返回空分组，且不触发任何查询；选中的类型先统计完整命中数，
    再取前 ``SEARCH_ITEMS_LIMIT`` 条。``prefetch`` 列出需要预取的关联：便签、待办
    与日程读取标签胶囊，笔记没有关联字段，调用点传空元组即可。返回的是模型实例
    而非已序列化数据，统一交由响应序列化器输出，避免同一批数据被序列化两次。
    """
    if not enabled:
        return {"items": [], "total": 0}
    total = queryset.count()
    items = list(queryset.prefetch_related(*prefetch)[:SEARCH_ITEMS_LIMIT])
    return {"items": items, "total": total}


class SearchView(APIView):
    """跨便签、待办、日程与笔记的关键字搜索端点。

    认证与权限沿用全局 ``IsAuthenticated``；四类记录都只检索当前登录用户自己的数据，
    因此搜索结果天然跨用户隔离，无需额外的对象级权限判断。
    """

    @extend_schema(
        tags=["search"],
        summary="全局搜索",
        parameters=[SearchQuerySerializer, TYPES_PARAMETER],
        responses=OpenApiResponse(response=SearchResponseSerializer, description="全局搜索结果"),
    )
    def get(self, request: Request) -> Response:
        """按关键字搜索当前用户的便签、待办、日程与笔记。

        四个查询集在构造阶段都不访问数据库，只有被 ``types`` 选中的类型才会执行，
        因此 ``types=todo`` 时其余三组的 ``items`` 与 ``total`` 恒为空值。
        """
        query = SearchQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        keyword: str = query.validated_data["q"]
        selected = _parse_types(request.query_params)
        owner = cast("User", request.user)

        payload = {
            "sticky_notes": _group_payload(
                _sticky_note_matches(owner, keyword),
                enabled=STICKY_NOTE_TYPE in selected,
            ),
            "todos": _group_payload(
                _todo_matches(owner, keyword),
                enabled=TODO_TYPE in selected,
            ),
            "events": _group_payload(
                _event_matches(owner, keyword),
                enabled=EVENT_TYPE in selected,
            ),
            "notes": _group_payload(
                _note_matches(owner, keyword),
                enabled=NOTE_TYPE in selected,
                prefetch=(),
            ),
        }
        return Response(SearchResponseSerializer(payload).data)
