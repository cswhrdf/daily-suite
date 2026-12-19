"""笔记应用的过滤器模块。

列表接口的查询参数集中在此声明，便于把「参数名」与「模型字段名」的对应关系
显式表达出来，而不用在视图里手写查询参数解析。
"""

from __future__ import annotations

from typing import TYPE_CHECKING

import django_filters
from django.db.models import Q

from notes.models.note import Note

if TYPE_CHECKING:
    from django.db.models import QuerySet


# 与便签过滤器同理，django-filter 缺少类型标注，只对继承语句局部忽略。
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


class SharedNoteFilterSet(django_filters.FilterSet):  # type: ignore[misc]
    """共享笔记列表过滤器：按作者用户名、标题与关键字筛选公开笔记。"""

    author = django_filters.CharFilter(
        field_name="owner__username",
        lookup_expr="exact",
        help_text="按作者用户名精确过滤。",
    )
    title = django_filters.CharFilter(
        field_name="title",
        lookup_expr="icontains",
        help_text="按标题模糊过滤。",
    )
    search = django_filters.CharFilter(
        method="filter_search",
        help_text="搜索关键词，匹配标题与 ``content_text``。",
    )

    class Meta:
        """过滤器元信息：字段全部显式声明，禁用按模型字段自动生成参数。"""

        model = Note
        fields: tuple[str, ...] = ()

    def filter_search(self, queryset: QuerySet[Note], _name: str, value: str) -> QuerySet[Note]:
        """在标题与搜索索引文本上做模糊匹配。"""
        return queryset.filter(Q(title__icontains=value) | Q(content_text__icontains=value))
