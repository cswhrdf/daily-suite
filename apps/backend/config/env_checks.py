"""环境连通性自检：把数据库、缓存与主机名的配置漂移在启动时暴露。

这些检查依赖真实外部服务（PostgreSQL、Redis），因此只在 ``DEBUG=True`` 的
本地开发环境随 system check 自动执行；测试与生产环境（``DEBUG=False``）默认
跳过，避免测试套件被迫连接外部服务、也避免拖慢线上启动流程。需要在任意
环境强制检查时，使用 ``manage.py check_env`` 命令。

每个检查都返回 ``None`` 表示通过、返回中文错误信息表示失败，便于单独编写
单元测试并保证分支覆盖。
"""

from __future__ import annotations

import socket
from typing import TYPE_CHECKING
from urllib.parse import urlsplit

from django.conf import settings
from django.core.cache import cache
from django.core.checks import Error
from django.db import connection
from django.db.utils import OperationalError

if TYPE_CHECKING:
    from collections.abc import Sequence

    from django.apps.config import AppConfig
    from django.core.checks import CheckMessage

# 缓存探针键：写入后立即回读并删除，避免在共享 Redis 中留下垃圾键。
# 实际键名会由 CACHES["default"]["KEY_PREFIX"] 自动加前缀。
CACHE_PROBE_KEY = "env-check-probe"
CACHE_PROBE_VALUE = "ok"
# 探针存活时间取最短值，即使删除失败也会自动过期，不会污染缓存。
CACHE_PROBE_TIMEOUT = 5


def check_database_connectivity() -> str | None:
    """检查默认数据库能否建立连接。

    通过 ``ensure_connection()`` 只做一次只读连接（不执行查询、不建表），
    成功返回 ``None``；捕获 ``OperationalError`` 后返回带主机与端口上下文的中文信息。
    """
    try:
        connection.ensure_connection()
    except OperationalError as exc:
        config = settings.DATABASES["default"]
        return f"数据库连接失败（HOST={config.get('HOST')!r}，PORT={config.get('PORT')!r}）：{exc}"
    return None


def check_cache_connectivity() -> str | None:
    """检查默认缓存（Redis）能否写入、回读并删除探针键。

    成功返回 ``None``；写入/回读过程中任何异常都转成中文错误信息。
    缓存后端可由 settings 替换，异常类型并不统一，故捕获范围放宽到 ``Exception``；
    ``KeyboardInterrupt`` 等 ``BaseException`` 不会被吞掉。
    """
    try:
        cache.set(CACHE_PROBE_KEY, CACHE_PROBE_VALUE, timeout=CACHE_PROBE_TIMEOUT)
        cached_value = cache.get(CACHE_PROBE_KEY)
        cache.delete(CACHE_PROBE_KEY)
    except Exception as exc:  # noqa: BLE001 - 缓存后端异常类型随实现而异，需统一上报
        return f"缓存（Redis）连接失败：{exc}"
    if cached_value != CACHE_PROBE_VALUE:
        return f"缓存（Redis）回读校验失败：期望 {CACHE_PROBE_VALUE!r}，实际 {cached_value!r}"
    return None


def check_hostname_resolution(host: str) -> str | None:
    """检查主机名能否被当前机器解析（IP 与域名两种输入都应通过）。

    成功返回 ``None``；``socket.gaierror`` 表示 DNS/主机名解析失败，返回中文信息。
    """
    try:
        socket.getaddrinfo(host, None)
    except socket.gaierror as exc:
        return f"主机名 {host!r} 无法解析：{exc}"
    return None


def extract_hostname(location: str) -> str:
    """从缓存连接串中提取主机名，供主机名解析检查使用。

    ``CACHES["default"]["LOCATION"]`` 通常是 ``redis://:密码@主机:端口/库号``；
    当取值不是 URL 形式（例如本地文件缓存路径）或带非法 IPv6 字面量时，
    原样返回字符串，保证检查本身不会因配置形态差异而抛异常。
    """
    try:
        hostname = urlsplit(location).hostname
    except ValueError:
        # 形如 ``redis://[::1`` 的不完整 IPv6 字面量会让 urlsplit 直接抛 ValueError。
        return location
    if hostname is None:
        return location
    return hostname


def get_check_targets() -> tuple[str, str]:
    """返回 ``(数据库主机, 缓存主机)``，两者均取自当前生效的 settings。"""
    db_config = settings.DATABASES["default"]
    cache_config = settings.CACHES["default"]
    return str(db_config.get("HOST", "")), extract_hostname(str(cache_config.get("LOCATION", "")))


def collect_env_check_messages() -> list[CheckMessage]:
    """执行全部环境检查，把失败项转成 Django 的 ERROR 级检查消息。

    全部通过时返回空列表；检查 id 固定为 ``daily_suite.env.E00x``，
    便于在输出中定位与检索。
    """
    db_host, cache_host = get_check_targets()
    results: list[tuple[str, str, str, str | None]] = [
        (
            "daily_suite.env.E001",
            "数据库连通性",
            "检查 POSTGRES_HOST / POSTGRES_PORT 是否正确，以及 PostgreSQL 是否已启动。",
            check_database_connectivity(),
        ),
        (
            "daily_suite.env.E002",
            "缓存（Redis）连通性",
            "检查 REDIS_URL 是否可达、密码与库号是否正确，以及 Redis 是否已启动。",
            check_cache_connectivity(),
        ),
        (
            "daily_suite.env.E003",
            f"数据库主机名解析（{db_host}）",
            "检查 .env 中的 POSTGRES_HOST 是否为当前机器可解析的主机名。",
            check_hostname_resolution(db_host),
        ),
        (
            "daily_suite.env.E004",
            f"Redis 主机名解析（{cache_host}）",
            "检查 .env 中 REDIS_URL 的主机名是否为当前机器可解析的主机名。",
            check_hostname_resolution(cache_host),
        ),
    ]
    return [
        Error(msg=f"{title}检查失败：{detail}", hint=hint, id=check_id)
        for check_id, title, hint, detail in results
        if detail is not None
    ]


def run_env_checks(
    app_configs: Sequence[AppConfig] | None = None,
    **kwargs: object,
) -> list[CheckMessage]:
    """Django system check 入口，仅在 ``DEBUG=True`` 时真正连接外部服务。

    测试（``test.py``）与生产（``prod.py``）都关闭了 DEBUG，因此不会因为
    运行 system check 而连接 PostgreSQL / Redis；需要无条件检查时走
    ``manage.py check_env``。
    """
    del app_configs, kwargs
    if not settings.DEBUG:
        return []
    return collect_env_check_messages()
