"""本地开发环境配置（``DJANGO_SETTINGS_MODULE=config.settings.dev``）。"""

from urllib.parse import urlsplit, urlunsplit

from . import base
from .base import *  # noqa: F403

# 本地默认开启调试；.env 里显式设置 DJANGO_DEBUG 时以其为准。
DEBUG = env.bool("DJANGO_DEBUG", default=True)  # noqa: F405

# 开发/冒烟专用端点（api/echo、api/schema）仅在开发与测试环境开放；
ENABLE_DEV_ENDPOINTS = True

# 本地开发默认放行 localhost/127.0.0.1（.env 提供该变量时以 .env 为准）。
# 注意 django-environ 0.14 的 env.list 在环境变量值与 default 字符串完全相同时会原样
# 返回该 default 字符串（未转成列表），导致 Django 报 ALLOWED_HOSTS 必须是列表；
# 故这里不传 default，显式区分「未设置」与「已设置」两种分支。
ALLOWED_HOSTS = (
    env.list("DJANGO_ALLOWED_HOSTS")  # noqa: F405
    if env.str("DJANGO_ALLOWED_HOSTS", default="")  # noqa: F405
    else ["localhost", "127.0.0.1"]
)

# Secure Cookie 只会在 HTTPS 下由浏览器保存，本地经 http://127.0.0.1:5400 联调时
# 必须关闭，否则「刷新页面自动换 Access」这条链路无法验证。
# 生产环境（prod.py）不覆盖本项，保持 base 中的 True。
SIMPLE_JWT = {
    **SIMPLE_JWT,  # noqa: F405
    "AUTH_COOKIE_SECURE": env.bool(  # noqa: F405
        "DJANGO_AUTH_COOKIE_SECURE",
        default=not DEBUG,
    ),
}

# .env 里的 POSTGRES_HOST 是 compose 服务名（postgres），只在容器网络内可解析；
# 宿主机直接跑 manage.py 时必须连回环地址，否则报“could not translate host name”。
# 需要连非本机库时用 POSTGRES_DEV_HOST 覆盖（compose 使用 prod 配置，不受本项影响）。
if not env.str("DATABASE_URL", default=""):  # noqa: F405
    DATABASES["default"]["HOST"] = env.str(  # noqa: F405
        "POSTGRES_DEV_HOST",
        default="127.0.0.1",
    )

# .env 里的 REDIS_URL 同样是 compose 服务名（redis），只在容器网络内可解析；
# 宿主机直接跑 manage.py 时，DRF 限流计数、缓存与 Celery 都会连不上而报
# “Name or service not known”，登录请求因此 500。这里只把主机名回环到 127.0.0.1，
# 端口、用户名、密码与库号保持不变，与上面 postgres 的 POSTGRES_DEV_HOST 对齐。
# 需要连非本机 Redis 时用 REDIS_DEV_HOST 覆盖主机，或用 REDIS_DEV_URL 整体覆盖连接串。
_redis_dev_url = env.str("REDIS_DEV_URL", default="")  # noqa: F405
if not _redis_dev_url:
    _redis_dev_parsed = urlsplit(base.REDIS_URL)
    _redis_dev_host = env.str("REDIS_DEV_HOST", default="127.0.0.1")  # noqa: F405
    _redis_dev_port = _redis_dev_parsed.port
    _redis_dev_netloc = (
        f"{_redis_dev_host}:{_redis_dev_port}" if _redis_dev_port is not None else _redis_dev_host
    )
    # netloc 可能带 user:password@ 前缀，先切出来再拼回，避免字符串替换误伤凭据。
    _redis_dev_userinfo, _, _ = _redis_dev_parsed.netloc.rpartition("@")
    if _redis_dev_userinfo:
        _redis_dev_netloc = f"{_redis_dev_userinfo}@{_redis_dev_netloc}"
    _redis_dev_url = urlunsplit(_redis_dev_parsed._replace(netloc=_redis_dev_netloc))

REDIS_URL = _redis_dev_url
# base 在导入时已把 CELERY_BROKER_URL 与 CACHES["default"]["LOCATION"] 固化成指向
# 服务名的字符串，只改 REDIS_URL 不会生效；必须显式同步这两处，否则限流器写的缓存
# 仍然连旧主机。用户显式设置 CELERY_BROKER_URL 时以其为准，缓存跟随 broker。
if env.str("CELERY_BROKER_URL", default=""):  # noqa: F405
    CACHES["default"]["LOCATION"] = base.CELERY_BROKER_URL  # noqa: F405
else:
    CELERY_BROKER_URL = _redis_dev_url
    CACHES["default"]["LOCATION"] = _redis_dev_url  # noqa: F405
