"""toolkit 应用的插件视图模块。

插件定义只读列表与插件开关配置的集合级读写端点集中在此；
认证与权限沿用全局 DRF 配置，本模块不覆盖认证类。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any, cast

from django.db import transaction
from drf_spectacular.utils import OpenApiResponse, extend_schema, extend_schema_view
from rest_framework import mixins, viewsets
from rest_framework.response import Response
from rest_framework.views import APIView

from toolkit.models.plugin import PluginConfig, PluginDefinition
from toolkit.serializers import (
    PluginConfigBulkUpdateSerializer,
    PluginConfigQuerySerializer,
    PluginConfigSerializer,
    PluginDefinitionSerializer,
)

if TYPE_CHECKING:
    from django.contrib.auth.models import User
    from rest_framework.request import Request

# 插件定义只有只读列表：注册表由开发者维护，接口不承担写入职责。
PLUGIN_DEFINITION_LIST_DESCRIPTION = (
    "插件定义的只读视图集。\n"
    "\n"
    "注册表由开发者维护，属于全局系统级数据，条目数量少且不区分用户，\n"
    "因此不分页，直接返回完整数组；客户端不得通过本接口写入任何字段。"
)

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


@extend_schema_view(
    list=extend_schema(
        tags=["plugin-definitions"],
        summary="列出插件定义",
        description=PLUGIN_DEFINITION_LIST_DESCRIPTION,
        responses=OpenApiResponse(
            response=PluginDefinitionSerializer(many=True),
            description="返回全部插件定义。",
        ),
    ),
)
class PluginDefinitionViewSet(mixins.ListModelMixin, viewsets.GenericViewSet[PluginDefinition]):
    """插件定义的只读视图集。

    注册表由开发者维护，属于全局系统级数据，条目数量少且不区分用户，
    因此不分页，直接返回完整数组；客户端不得通过本接口写入任何字段。
    """

    serializer_class = PluginDefinitionSerializer
    queryset = PluginDefinition.objects.all()
    # 注册表条目少且只需稳定按 key 升序，无需筛选与排序参数，故显式清空过滤链。
    filter_backends = ()
    # 条目数量与插件数同量级，分页只会让前端多一次翻页，故整表返回。
    pagination_class = None
    # 只保留读方法：注册表写入由开发者在前端之外完成。
    http_method_names = ("get", "head", "options")


class PluginConfigView(APIView):
    """插件开关配置的集合级读写端点，仅提供列表与整作用域覆盖两种操作。

    配置天然以「作用域」为聚合单位：前端总是整块提交某个笔记/文件夹/用户下的
    开关快照，逐条增删改会留下半更新状态，因此不提供 detail 路由，改用集合级的
    PUT 做覆盖式写入。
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
