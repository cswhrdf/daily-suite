"""toolkit 应用的过滤器模块。

列表接口的查询参数集中在此声明，便于把「参数名」与「模型字段名」不一致的场景
（如 ``tag`` 对应 ``tags`` 关联表）显式表达出来，而不用在视图里手写查询参数解析。
"""

from __future__ import annotations

from typing import TYPE_CHECKING

import django_filters
from django.db.models import Q

from toolkit.models.event import Event
from toolkit.models.note import Note

if TYPE_CHECKING:
    from datetime import datetime

    from django.db.models import QuerySet


# 与便签过滤器同理，django-filter 缺少类型标注，只对继承语句局部忽略。
class EventFilterSet(django_filters.FilterSet):  # type: ignore[misc]
    """日程列表过滤器。

    ``start`` 与 ``end`` 表达查询区间 ``[start, end)``，按相交语义筛选：
    事件 ``[starts_at, ends_at)`` 与查询区间相交，当且仅当
    ``starts_at < end`` 且 ``ends_at > start``（两边都是半开区间）。
    因此事件结束恰好等于区间起点不算相交，事件开始恰好等于区间终点也不算相交。
    单边缺失时对应边界不设限，两个参数都缺失时不追加任何范围条件。
    """

    # 标签按主键筛选，走多对多关联表；``distinct`` 避免命中多个标签时出现重复行。
    tag = django_filters.NumberFilter(field_name="tags", distinct=True)
    # 关键字在标题与描述上做不区分大小写的模糊匹配。
    search = django_filters.CharFilter(method="filter_search")
    # 范围下界：事件必须结束于该时刻之后，恰好等于该时刻的事件不算相交。
    start = django_filters.IsoDateTimeFilter(method="filter_start")
    # 范围上界：事件必须开始于该时刻之前，恰好等于该时刻的事件不算相交。
    end = django_filters.IsoDateTimeFilter(method="filter_end")

    class Meta:
        """过滤器元信息：字段全部显式声明，禁用按模型字段自动生成参数。"""

        model = Event
        fields: tuple[str, ...] = ()

    def filter_search(self, queryset: QuerySet[Event], _name: str, value: str) -> QuerySet[Event]:
        """在标题与描述上做模糊匹配。"""
        return queryset.filter(Q(title__icontains=value) | Q(description__icontains=value))

    def filter_start(
        self,
        queryset: QuerySet[Event],
        _name: str,
        value: datetime,
    ) -> QuerySet[Event]:
        """只保留结束于查询区间起点之后的事件（相等不算相交）。"""
        return queryset.filter(ends_at__gt=value)

    def filter_end(
        self,
        queryset: QuerySet[Event],
        _name: str,
        value: datetime,
    ) -> QuerySet[Event]:
        """只保留开始于查询区间终点之前的事件（相等不算相交）。"""
        return queryset.filter(starts_at__lt=value)


# 与前面几个过滤器同理，django-filter 缺少类型标注，只对继承语句局部忽略。
class NoteFilterSet(django_filters.FilterSet):  # type: ignore[misc]
    """笔记列表过滤器。

    ``folder`` 按所属文件夹主键精确过滤，留空表示不按文件夹过滤；关键字在标题
    与服务端生成的 ``content_text`` 上做不区分大小写的模糊匹配，避免对
    Markdown 源做全文扫描。
    """

    folder = django_filters.NumberFilter(
        field_name="folder",
        help_text="按文件夹主键过滤；留空表示不按文件夹过滤。",
    )
    search = django_filters.CharFilter(
        method="filter_search",
        help_text="搜索关键词，匹配 ``content_text``。",
    )

    class Meta:
        """过滤器元信息：字段全部显式声明，禁用按模型字段自动生成参数。"""

        model = Note
        fields: tuple[str, ...] = ()

    def filter_search(self, queryset: QuerySet[Note], _name: str, value: str) -> QuerySet[Note]:
        """在标题与搜索索引文本上做模糊匹配。"""
        return queryset.filter(Q(title__icontains=value) | Q(content_text__icontains=value))
