"""plugins 应用的插件定义视图模块。

插件定义只读列表端点集中在此；认证与权限沿用全局 DRF 配置，本模块不覆盖认证类。
插件开关配置的读写端点依赖 ``Folder`` / ``Note`` 的作用域校验，迁入
:mod:`notes.views`。
"""

from __future__ import annotations

from drf_spectacular.utils import OpenApiResponse, extend_schema, extend_schema_view
from rest_framework import mixins, viewsets

from plugins.models.plugin import PluginDefinition
from plugins.serializers import PluginDefinitionSerializer

# 插件定义只有只读列表：注册表由开发者维护，接口不承担写入职责。
PLUGIN_DEFINITION_LIST_DESCRIPTION = (
    "插件定义的只读视图集。\n"
    "\n"
    "注册表由开发者维护，属于全局系统级数据，条目数量少且不区分用户，\n"
    "因此不分页，直接返回完整数组；客户端不得通过本接口写入任何字段。"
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
