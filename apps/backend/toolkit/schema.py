"""toolkit 视图集的 OpenAPI 声明工厂。

四个业务视图集的增删改查操作共用同一套中文摘要与响应描述，差异只在实体中文名
与删除操作的说明文案；把六段声明收敛到本模块后，各视图集只需调用一次
``crud_schema_view``，不必逐字重复书写 ``@extend_schema_view`` 的六个关键字参数。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from drf_spectacular.utils import OpenApiResponse, extend_schema, extend_schema_view

if TYPE_CHECKING:
    from collections.abc import Callable

    from rest_framework.serializers import BaseSerializer


def crud_schema_view[ViewSetT](
    serializer_class: type[BaseSerializer[Any]],
    entity_label: str,
    *,
    destroy_description: str,
) -> Callable[[type[ViewSetT]], type[ViewSetT]]:
    """生成标准增删改查六操作的中文 OpenAPI 声明。

    ``entity_label`` 是实体中文名（如「标签」），列表、新建、详情、整体更新、
    局部更新、删除六个操作的摘要与响应描述都由它拼出；删除操作的说明各实体互不
    相同，由调用方以 ``destroy_description`` 逐字传入，避免模板化改写文案。

    ``serializer_class`` 只原样转发给 drf_spectacular 的 ``extend_schema`` 用于
    推导响应结构，工厂本身不对它做任何类型约束；因此这里用 ``BaseSerializer`` 的
    宽类型接收，避免具体 ``ModelSerializer[模型]`` 子类在类型检查器下被判为不兼容。
    """
    return extend_schema_view(
        list=extend_schema(
            summary=f"列出{entity_label}",
            responses=OpenApiResponse(
                response=serializer_class(many=True),
                description=f"分页返回当前用户的{entity_label}列表。",
            ),
        ),
        create=extend_schema(
            summary=f"新建{entity_label}",
            responses=OpenApiResponse(
                response=serializer_class,
                description=f"返回新建的{entity_label}。",
            ),
        ),
        retrieve=extend_schema(
            summary=f"获取{entity_label}详情",
            responses=OpenApiResponse(
                response=serializer_class,
                description=f"返回指定{entity_label}。",
            ),
        ),
        update=extend_schema(
            summary=f"整体更新{entity_label}",
            responses=OpenApiResponse(
                response=serializer_class,
                description=f"返回更新后的{entity_label}。",
            ),
        ),
        partial_update=extend_schema(
            summary=f"局部更新{entity_label}",
            responses=OpenApiResponse(
                response=serializer_class,
                description=f"返回更新后的{entity_label}。",
            ),
        ),
        destroy=extend_schema(
            summary=f"删除{entity_label}",
            responses={
                204: OpenApiResponse(
                    response=None,
                    description=destroy_description,
                ),
            },
        ),
    )
