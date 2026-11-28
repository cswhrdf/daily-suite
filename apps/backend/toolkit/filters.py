"""toolkit 应用的过滤器模块。

列表接口的查询参数集中在此声明，便于把「参数名」与「模型字段名」不一致的场景
（如 ``tag`` 对应 ``tags`` 关联表）显式表达出来，而不用在视图里手写查询参数解析。
"""

from __future__ import annotations

from typing import TYPE_CHECKING

import django_filters
from django.db.models import Q
from django.utils import timezone

from toolkit.models.sticky_note import StickyNote
from toolkit.models.todo import TODO_STATUS_DONE, Todo

if TYPE_CHECKING:
    from django.db.models import QuerySet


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
