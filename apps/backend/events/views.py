"""日程应用的视图模块。

业务视图集按功能模块分组；认证与权限沿用全局 DRF 配置，本模块不覆盖认证类。
「按归属用户过滤 + 新建时写入归属」规则见 :mod:`core.views.base`。
"""

from __future__ import annotations

from core.schema import crud_schema_view
from core.views.base import OwnerScopedModelViewSet
from events.filters import EventFilterSet
from events.models.event import Event
from events.serializers import EventSerializer

# 日程列表的默认排序：按开始时间升序，日历按时间轴渲染时无需前端重排。
EVENT_DEFAULT_ORDERING: tuple[str, ...] = ("starts_at",)


@crud_schema_view(
    EventSerializer,
    "日程",
    destroy_description="日程已删除，日历中的对应标记随之移除。",
)
class EventViewSet(OwnerScopedModelViewSet[Event]):
    """日程的增删改查视图集。

    查询集始终按当前登录用户过滤，访问他人日程在取对象阶段即返回 404；
    列表支持标签、关键字与时间范围（相交语义）筛选，默认按开始时间升序。
    本期只提供 CRUD 与范围查询，不设自定义动作。
    """

    serializer_class = EventSerializer
    # 归属过滤由基类统一追加，这里用 all() 提供模型信息供 schema 生成推导。
    queryset = Event.objects.all()
    filterset_class = EventFilterSet
    # 显式白名单：只允许按这三个字段排序，避免客户端借助任意字段探测内部结构。
    ordering_fields = ("starts_at", "created_at", "updated_at")
    ordering = EVENT_DEFAULT_ORDERING
