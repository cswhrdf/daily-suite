"""标签应用的视图模块。

标签视图集沿用全局 DRF 认证与权限配置，并按归属用户过滤查询集；
共用的「按归属用户过滤 + 新建时写入归属」规则见 :mod:`core.views.base`。
"""

from __future__ import annotations

from core.schema import crud_schema_view
from core.views.base import OwnerScopedModelViewSet
from tags.models.tag import Tag
from tags.serializers import TagSerializer


@crud_schema_view(
    TagSerializer,
    "标签",
    destroy_description="标签已删除，关联的便签、待办、日程不受影响。",
)
class TagViewSet(OwnerScopedModelViewSet[Tag]):
    """全局标签的增删改查视图集。

    查询集始终按当前登录用户过滤，因此访问他人的标签在取对象阶段即返回 404，
    不依赖额外的对象级权限类。
    """

    serializer_class = TagSerializer
    # 归属过滤由基类统一追加，这里用 all() 提供模型信息供 schema 生成推导；
    # 若用 none()，基类拿到的已经是空集，追加 owner 过滤后永远取不到数据。
    queryset = Tag.objects.all()
    search_fields = ("name",)
    ordering_fields = ("name", "created_at")
    # 未显式传 ordering 时默认按名称升序，保证列表顺序稳定。
    ordering = ("name",)
