"""URL configuration for config project.

The `urlpatterns` list routes URLs to views. For more information please see:
    https://docs.djangoproject.com/en/6.1/topics/http/urls/

Examples:
Function views
    1. Add an import:  from my_app import views
    2. Add a URL to urlpatterns:  path('', views.home, name='home')
Class-based views
    1. Add an import:  from other_app.views import Home
    2. Add a URL to urlpatterns:  path('', Home.as_view(), name='home')
Including another URLconf
    1. Import the include() function: from django.urls import include, path
    2. Add a URL to urlpatterns:  path('blog/', include('blog.urls'))

"""

from django.conf import settings
from django.contrib import admin
from django.urls import include, path
from drf_spectacular.views import SpectacularAPIView

from config.auth_views import LoginView, LogoutView, MeView, RefreshView
from config.views import EchoView, health

urlpatterns = [
    path("admin/", admin.site.urls),
    path("health/", health, name="health"),
    # 容器编排 / 反向代理统一探活路径（nginx.conf 与 compose healthcheck 均指向 /healthz）。
    # 刻意不带末尾斜杠：探针不会因 APPEND_SLASH 收到 301，nginx 的精确匹配也能直接命中。
    path("healthz", health, name="healthz"),
    path("api/auth/login/", LoginView.as_view(), name="auth-login"),
    path("api/auth/refresh/", RefreshView.as_view(), name="auth-refresh"),
    path("api/auth/logout/", LogoutView.as_view(), name="auth-logout"),
    path("api/auth/me/", MeView.as_view(), name="auth-me"),
]

# 开发/测试专用端点（api/echo、api/schema）：仅在 ENABLE_DEV_ENDPOINTS 为真时注册，
# 生产在 prod.py 中显式关闭该开关，因此生产环境不会暴露这两个路由。
# 测试只加载 config.settings.test（开关恒为 True），False 分支无法被测试执行，
# 故显式声明 no branch，避免分支覆盖率门禁误判；生产行为由 prod settings 手工核验。
if settings.ENABLE_DEV_ENDPOINTS:  # pragma: no branch
    urlpatterns += [
        path("api/echo/", EchoView.as_view(), name="echo"),
        path("api/schema/", SpectacularAPIView.as_view(), name="schema"),
    ]

# 业务路由统一挂在 /api/ 下：config.api_urls 汇总各 app 路由，其中的 DefaultRouter
# 会为每个注册的 ViewSet 生成带尾斜杠的标准路由（与 APPEND_SLASH 行为一致）。
# 放在最后，先匹配上面更具体的认证与 schema 路径，避免被路由根视图抢先。
urlpatterns.append(path("api/", include("config.api_urls")))
