"""真实后端 E2E 环境配置（``DJANGO_SETTINGS_MODULE=config.settings.e2e``）。

供 CI 与本地冒烟启动真实后端时使用：沿用 ``dev`` 的调试开关、回环数据库/Redis
地址与非 Secure Cookie，仅关闭 DRF 限流——真实后端 E2E 每个用例都要重新登录，
默认的 login 限流（5/min）会在同一分钟内触发 429，导致冒烟随机失败。
"""

from .dev import *  # noqa: F403

# 与 test.py 同理：rate 显式置 None 而非删键，ScopedRateThrottle 会在作用域缺失时
# 抛 ImproperlyConfigured，置 None 则直接放行且不访问缓存计数。
REST_FRAMEWORK = {
    **REST_FRAMEWORK,  # noqa: F405
    "DEFAULT_THROTTLE_CLASSES": [],
    "DEFAULT_THROTTLE_RATES": {
        "anon": None,
        "user": None,
        "login": None,
    },
}
