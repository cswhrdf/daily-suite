"""toolkit 应用的过滤器模块。

列表接口的查询参数集中在此声明，便于把「参数名」与「模型字段名」不一致的场景
（如 ``tag`` 对应 ``tags`` 关联表）显式表达出来，而不用在视图里手写查询参数解析。
"""

from __future__ import annotations

from datetime import timedelta
from typing import TYPE_CHECKING

import django_filters
from django.db.models import Q
from django.utils import timezone

from toolkit.models.event import Event
from toolkit.models.note import Note
from toolkit.models.sticky_note import StickyNote
from toolkit.models.todo import TODO_STATUS_DONE, Todo

if TYPE_CHECKING:
    from datetime import datetime

    from django.db.models import QuerySet

# 时间分组的四个互斥桶，取值与前端 ``todoTimeGroup`` 的返回值逐字一致。
GROUP_TODAY = "today"
GROUP_WEEK = "week"
GROUP_INBOX = "inbox"
GROUP_LATER = "later"

# 参数取值即桶名，展开成 django-filter 需要的 (值, 展示名) 二元组。
TODO_GROUP_CHOICES: tuple[tuple[str, str], ...] = (
    (GROUP_TODAY, GROUP_TODAY),
    (GROUP_WEEK, GROUP_WEEK),
    (GROUP_INBOX, GROUP_INBOX),
    (GROUP_LATER, GROUP_LATER),
)


# django-filter 26.2 未附带 py.typed，mypy 因此把 FilterSet 视作 Any；
# 这里只对继承语句局部忽略该告警，字段声明与查询行为仍按运行期契约使用。
class StickyNoteFilterSet(django_filters.FilterSet):  # type: ignore[misc]
    """便签列表过滤器。

    归档状态按 ``is_archived`` 精确过滤；``tag`` 接收标签主键，
    按标签关联表筛选，``distinct`` 避免同一便签命中多个标签时出现重复行。
    """

    tag = django_filters.NumberFilter(field_name="tags", distinct=True)

    class Meta:
        """过滤器元信息：模型级字段按归档状态精确过滤，参数别名由显式字段提供。"""

        model = StickyNote
        fields = ("is_archived",)


# 与便签过滤器同理，django-filter 缺少类型标注，只对继承语句局部忽略。
class TodoFilterSet(django_filters.FilterSet):  # type: ignore[misc]
    """待办列表过滤器。

    所有参数都显式声明，避免 django-filter 依据模型字段自动生成参数时把
    多对多字段或非模型字段推导成不存在的查询。截止时间过滤采用半开区间：
    ``due_after`` 含下界、``due_before`` 不含上界，相邻两秒的边界值不会同时命中。
    ``group`` 按自然日/自然周把待办分成 ``today``/``week``/``inbox``/``later``
    四个互斥桶，语义与前端 ``todoTimeGroup`` 保持一致。
    """

    # 标签按主键筛选，走多对多关联表；``distinct`` 避免命中多个标签时出现重复行。
    tag = django_filters.NumberFilter(field_name="tags", distinct=True)
    # 关键字在标题与描述上做不区分大小写的模糊匹配。
    search = django_filters.CharFilter(method="filter_search")
    status = django_filters.CharFilter(field_name="status", lookup_expr="exact")
    priority = django_filters.CharFilter(field_name="priority", lookup_expr="exact")
    # 父任务同样以主键参数名暴露，``field_name`` 指向模型上的 ``parent`` 外键。
    parent_id = django_filters.NumberFilter(field_name="parent")
    due_after = django_filters.IsoDateTimeFilter(field_name="due_at", lookup_expr="gte")
    due_before = django_filters.IsoDateTimeFilter(field_name="due_at", lookup_expr="lt")
    # 逾期指「未完成且截止时间早于当前时间」，已完成待办即使超时也不算逾期。
    overdue = django_filters.BooleanFilter(method="filter_overdue")
    # 时间分组按服务器本地时区的自然日/自然周边界分桶，供前端按桶分页拉取。
    group = django_filters.ChoiceFilter(method="filter_group", choices=TODO_GROUP_CHOICES)

    class Meta:
        """过滤器元信息：字段全部显式声明，禁用按模型字段自动生成参数。"""

        model = Todo
        fields: tuple[str, ...] = ()

    def filter_search(self, queryset: QuerySet[Todo], _name: str, value: str) -> QuerySet[Todo]:
        """在标题与描述上做模糊匹配。"""
        return queryset.filter(Q(title__icontains=value) | Q(description__icontains=value))

    def filter_overdue(
        self,
        queryset: QuerySet[Todo],
        _name: str,
        value: bool,  # noqa: FBT001 - 过滤器按 django-filter 约定接收布尔值
    ) -> QuerySet[Todo]:
        """按逾期语义筛选：``true`` 只返回逾期待办，``false`` 返回其余待办。

        非逾期分支显式包含「未设置截止时间」，避免 ``exclude`` 在 NULL 列上
        因三值逻辑把没有截止时间的待办一并排除。
        """
        now = timezone.now()
        if value:
            return queryset.filter(due_at__lt=now).exclude(status=TODO_STATUS_DONE)
        return queryset.filter(
            Q(due_at__isnull=True) | Q(due_at__gte=now) | Q(status=TODO_STATUS_DONE),
        )

    def filter_group(self, queryset: QuerySet[Todo], _name: str, value: str) -> QuerySet[Todo]:
        """按前端「时间分组」的四个互斥桶筛选待办。

        边界按服务器本地时区的自然日与自然周（周一为一周起点）计算，判断顺序与前端
        ``todoTimeGroup`` 一致：先「逾期未完成或今天到期」，再「本周内」，
        其余按有无截止时间落到 ``inbox`` 与 ``later``。

        因前端把「今天到期」优先判给 ``today``，本周已完成分支必须以
        ``start_of_today`` 为上界而非 ``start_of_tomorrow``，否则今天已完成的待办
        会同时命中 ``today`` 与 ``week`` 两个桶。已完成但截止时间在本周更早日期上的
        待办归 ``week``；早于本周或晚于本周的已完成待办才归 ``later``。
        """
        start_of_today = timezone.localtime(timezone.now()).replace(
            hour=0,
            minute=0,
            second=0,
            microsecond=0,
        )
        start_of_week = start_of_today - timedelta(days=start_of_today.weekday())
        start_of_tomorrow = start_of_today + timedelta(days=1)
        start_of_next_week = start_of_week + timedelta(days=7)

        if value == GROUP_TODAY:
            return queryset.filter(
                (Q(due_at__lt=start_of_today) & ~Q(status=TODO_STATUS_DONE))
                | Q(due_at__gte=start_of_today, due_at__lt=start_of_tomorrow),
            )
        if value == GROUP_WEEK:
            return queryset.filter(
                (
                    Q(due_at__gte=start_of_week, due_at__lt=start_of_today)
                    & Q(status=TODO_STATUS_DONE)
                )
                | Q(due_at__gte=start_of_tomorrow, due_at__lt=start_of_next_week),
            )
        if value == GROUP_INBOX:
            return queryset.filter(due_at__isnull=True)
        return queryset.filter(
            Q(due_at__lt=start_of_week, status=TODO_STATUS_DONE)
            | Q(due_at__gte=start_of_next_week),
        )


# 与前面两个过滤器同理，django-filter 缺少类型标注，只对继承语句局部忽略。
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
