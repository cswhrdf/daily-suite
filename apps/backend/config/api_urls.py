"""API 路由汇总。

单一 DefaultRouter 承载各业务 ViewSet（保留 api-root 与路由顺序），函数路由挂在其后。
"""

from django.urls import path
from rest_framework.routers import DefaultRouter

from dashboard.dashboard import DashboardView
from dashboard.search import SearchView
from events.views import EventViewSet
from notes.views import (
    FolderViewSet,
    NoteStyleViewSet,
    NoteViewSet,
    PluginConfigView,
    SharedNoteViewSet,
)
from plugins.views import PluginDefinitionViewSet
from stickynotes.views import StickyNoteViewSet
from tags.views import TagViewSet
from todos.views import TodoViewSet

router = DefaultRouter()
# 显式指定 basename，保证路由名固定为 tag-list / tag-detail，不随模型类名变化。
router.register("tags", TagViewSet, basename="tag")
# 便签路由名固定为 stickynote-list / stickynote-detail，
# 两个动作据此派生为 stickynote-reorder 与 stickynote-convert-to-todo。
router.register("sticky-notes", StickyNoteViewSet, basename="stickynote")
# 待办路由名固定为 todo-list / todo-detail，移动动作派生为 todo-move。
router.register("todos", TodoViewSet, basename="todo")
# 日程路由名固定为 event-list / event-detail，列表支持时间范围相交查询。
router.register("events", EventViewSet, basename="event")
# 文件夹与笔记路由名固定为 folder-* / note-*，层级关系由前端按 ``parent_id`` 组树。
router.register("folders", FolderViewSet, basename="folder")
# 共享笔记路由必须先于 ``notes`` 注册，否则 ``notes/shared/`` 会被笔记详情路由当成主键。
router.register("notes/shared", SharedNoteViewSet, basename="shared-note")
router.register("notes", NoteViewSet, basename="note")
# 样式模板路由生成 note-style-*，global-bind 动作派生为 note-style-global-bind。
router.register("note-styles", NoteStyleViewSet, basename="note-style")

# 首页聚合、全局搜索与插件相关端点不是标准模型视图集，直接以函数路由挂在路由表之后；
# 全部带尾斜杠，与 ``APPEND_SLASH`` 及前端请求路径保持一致。
urlpatterns = [
    *router.urls,
    path("dashboard/", DashboardView.as_view(), name="dashboard"),
    path("search/", SearchView.as_view(), name="search"),
    path(
        "plugin-definitions/",
        PluginDefinitionViewSet.as_view({"get": "list"}),
        name="plugin-definition-list",
    ),
    path("plugin-configs/", PluginConfigView.as_view(), name="plugin-config"),
]
