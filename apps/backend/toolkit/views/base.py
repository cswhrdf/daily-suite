"""toolkit 视图集的共用基类模块。

归属单个用户的业务视图集都要求「查询结果只含当前登录用户的数据」「新建时自动写入
归属用户」，把这两条规则集中到基类可避免每个视图集各写一遍，也避免某处漏写导致越权。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, cast

from django.db.models import Model
from rest_framework import viewsets

if TYPE_CHECKING:
    from django.contrib.auth.models import User
    from django.db.models import QuerySet
    from rest_framework.serializers import BaseSerializer


class OwnerScopedModelViewSet[ModelT: Model](viewsets.ModelViewSet[ModelT]):
    """按归属用户隔离数据的 ModelViewSet 基类。

    子类只需声明 ``serializer_class`` 与 ``queryset``：``get_queryset`` 一律追加
    ``owner=当前用户`` 过滤，``perform_create`` 一律把归属写为当前用户。
    由于过滤条件由基类统一添加，子类的 ``queryset`` 可以直接用
    ``Model.objects.all()`` 供 schema 生成推导模型，不会泄露他人数据。

    需要额外过滤或额外写入字段的子类可以覆写对应方法，但覆写 ``get_queryset``
    时必须调用 ``super().get_queryset()`` 保留归属过滤。
    """

    @property
    def owner(self) -> User:
        """当前登录用户。

        全局 ``IsAuthenticated`` 已保证请求带有登录用户，这里的 cast 仅用于把
        DRF 声明为「具名用户或匿名用户」的联合类型收窄到项目实际使用的用户模型。
        """
        return cast("User", self.request.user)

    def get_queryset(self) -> QuerySet[ModelT]:
        """只返回当前登录用户拥有的记录。

        访问他人记录会在取对象阶段直接 404，不依赖额外的对象级权限类。
        """
        return super().get_queryset().filter(owner=self.owner)

    def perform_create(self, serializer: BaseSerializer[ModelT]) -> None:
        """落库时把记录归属设为当前登录用户。"""
        serializer.save(owner=self.owner)
