"""测试环境配置（``DJANGO_SETTINGS_MODULE=config.settings.test``）。"""

from .base import *  # noqa: F403

# 测试环境同样关闭 DEBUG，避免错误页细节被断言依赖。
DEBUG = False

# 开发/冒烟专用端点（api/echo、api/schema）仅在开发与测试环境开放；
ENABLE_DEV_ENDPOINTS = True

# 测试不关心哈希强度，用最快的 MD5 实现加速用例（生产仍用 base 的 Argon2）。
PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]

# 本地测试默认直连本机 PostgreSQL（.env 里的 HOST 可能是容器服务名）；
# CI 通过 DATABASE_URL 指向 PG service 时，base 已按 DATABASE_URL 建库，此处不再覆盖。
if not env.str("DATABASE_URL", default=""):  # noqa: F405
    DATABASES["default"]["HOST"] = env.str(  # noqa: F405
        "POSTGRES_TEST_HOST",
        default="127.0.0.1",
    )

# 测试关闭限流：CI 无 Redis 服务（DRF throttle 计数依赖 default cache 会连 Redis 失败），
# 且登录等用例会反复请求触发 429；生产/开发仍保留 base 中的限流配置。
# rate 显式置 None 而非删键：ScopedRateThrottle 会在作用域缺失时抛
# ImproperlyConfigured，而 None 会让 SimpleRateThrottle 直接放行且不访问 cache。
REST_FRAMEWORK["DEFAULT_THROTTLE_CLASSES"] = []  # noqa: F405
REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"] = {  # noqa: F405
    "anon": None,
    "user": None,
    "login": None,
}
