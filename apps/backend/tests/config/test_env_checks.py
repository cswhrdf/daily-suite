"""``config.env_checks`` 的单元测试：用 mock 覆盖连通性检查的成功与失败分支。"""

from __future__ import annotations

import socket
from typing import TYPE_CHECKING

import allure
from django.core.checks import ERROR
from django.db.utils import OperationalError
from django.test import override_settings
from redis.exceptions import ConnectionError as RedisConnectionError

from config import env_checks

if TYPE_CHECKING:
    import pytest
    from django.core.checks import CheckMessage

pytestmark = [
    allure.epic("基础设施"),
    allure.feature("环境连通性自检"),
    allure.label("layer", "unit"),
    allure.severity(allure.severity_level.NORMAL),
]

# 伪造 getaddrinfo 的返回值类型：字段依次为地址族、套接字类型、协议、规范名与地址。
GetAddrInfoResult = list[tuple[socket.AddressFamily, socket.SocketKind, int, str, tuple[str, int]]]


class _FakeConnection:
    """替代 ``django.db.connection`` 的假连接对象。"""

    def __init__(self, error: OperationalError | None = None) -> None:
        """保存待抛出的异常，并初始化调用标记。"""
        self.error = error
        self.called = False

    def ensure_connection(self) -> None:
        """记录调用；配置了异常时直接抛出。"""
        self.called = True
        if self.error is not None:
            raise self.error


class _FakeCache:
    """替代 ``django.core.cache.cache`` 的假缓存后端。"""

    def __init__(self, *, read_back: str | None = None, error: Exception | None = None) -> None:
        """保存预设回读值与待抛出的异常。"""
        self.read_back = read_back
        self.error = error
        self.saved: dict[str, str] = {}
        self.deleted: list[str] = []

    def set(
        self,
        key: str,
        value: str,
        *,
        timeout: int | None = None,  # noqa: ARG002 - 需与真实后端的关键字参数保持一致
    ) -> None:
        """记录写入内容，或在预设异常时失败。"""
        self._raise_if_needed()
        self.saved[key] = value

    def get(self, key: str) -> str | None:
        """返回预设回读值；未预设时回读刚刚写入的值。"""
        self._raise_if_needed()
        if self.read_back is not None:
            return self.read_back
        return self.saved.get(key)

    def delete(self, key: str) -> None:
        """记录被删除的键。"""
        self._raise_if_needed()
        self.deleted.append(key)

    def _raise_if_needed(self) -> None:
        """存在预设异常时抛出，用于模拟后端不可达。"""
        if self.error is not None:
            raise self.error


def test_check_database_connectivity_returns_none_on_success(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """数据库连接成功时返回 None。"""
    fake = _FakeConnection()
    monkeypatch.setattr(env_checks, "connection", fake)
    assert env_checks.check_database_connectivity() is None
    assert fake.called


@override_settings(DATABASES={"default": {"HOST": "db.internal", "PORT": "5433"}})
def test_check_database_connectivity_reports_context(monkeypatch: pytest.MonkeyPatch) -> None:
    """连接失败时返回带 host/port 上下文的中文错误信息。"""
    fake = _FakeConnection(OperationalError("connection refused"))
    monkeypatch.setattr(env_checks, "connection", fake)
    message = env_checks.check_database_connectivity()
    assert message is not None
    assert "数据库连接失败" in message
    assert "db.internal" in message
    assert "5433" in message
    assert "connection refused" in message


def test_check_cache_connectivity_returns_none_on_success(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """缓存可写入、回读且删除成功时返回 None。"""
    fake = _FakeCache()
    monkeypatch.setattr(env_checks, "cache", fake)
    assert env_checks.check_cache_connectivity() is None
    assert fake.saved[env_checks.CACHE_PROBE_KEY] == env_checks.CACHE_PROBE_VALUE
    assert fake.deleted == [env_checks.CACHE_PROBE_KEY]


def test_check_cache_connectivity_reports_backend_error(monkeypatch: pytest.MonkeyPatch) -> None:
    """缓存后端不可达时返回中文错误信息。"""
    fake = _FakeCache(error=RedisConnectionError("connection refused"))
    monkeypatch.setattr(env_checks, "cache", fake)
    message = env_checks.check_cache_connectivity()
    assert message is not None
    assert "缓存（Redis）连接失败" in message
    assert "connection refused" in message


def test_check_cache_connectivity_reports_mismatch(monkeypatch: pytest.MonkeyPatch) -> None:
    """回读值与写入值不一致时返回校验失败信息。"""
    fake = _FakeCache(read_back="stale")
    monkeypatch.setattr(env_checks, "cache", fake)
    message = env_checks.check_cache_connectivity()
    assert message is not None
    assert "回读校验失败" in message
    assert "stale" in message


def test_check_hostname_resolution_accepts_ip(monkeypatch: pytest.MonkeyPatch) -> None:
    """IP 地址同样应被 getaddrinfo 正常解析。"""
    calls: list[str] = []

    def fake_getaddrinfo(host: str, _port: int | None) -> GetAddrInfoResult:
        calls.append(host)
        return []

    monkeypatch.setattr(socket, "getaddrinfo", fake_getaddrinfo)
    assert env_checks.check_hostname_resolution("127.0.0.1") is None
    assert calls == ["127.0.0.1"]


def test_check_hostname_resolution_reports_gaierror(monkeypatch: pytest.MonkeyPatch) -> None:
    """解析失败时返回包含主机名的中文错误信息。"""

    def fake_getaddrinfo(_host: str, _port: int | None) -> GetAddrInfoResult:
        raise socket.gaierror(-2, "Name or service not known")

    monkeypatch.setattr(socket, "getaddrinfo", fake_getaddrinfo)
    message = env_checks.check_hostname_resolution("no-such-host.invalid")
    assert message is not None
    assert "no-such-host.invalid" in message
    assert "无法解析" in message


def test_extract_hostname_parses_redis_url() -> None:
    """标准 Redis 连接串应解析出主机名（忽略凭据与端口）。"""
    assert env_checks.extract_hostname("redis://:secret@127.0.0.1:6379/0") == "127.0.0.1"


def test_extract_hostname_falls_back_on_invalid_ipv6() -> None:
    """非法 IPv6 字面量让 ``urlsplit`` 报错时原样返回输入。"""
    location = "redis://[::1"
    assert env_checks.extract_hostname(location) == location


def test_extract_hostname_falls_back_for_non_url() -> None:
    """非 URL 形式（如本地文件缓存路径）没有主机名，原样返回输入。"""
    assert env_checks.extract_hostname("local-file-cache") == "local-file-cache"


@override_settings(
    DATABASES={"default": {"HOST": "db.internal", "PORT": "5433"}},
    CACHES={"default": {"LOCATION": "redis://:secret@cache.internal:6379/0"}},
)
def test_get_check_targets_reads_settings() -> None:
    """数据库主机取自 DATABASES，缓存主机从 CACHES 的 LOCATION 解析。"""
    assert env_checks.get_check_targets() == ("db.internal", "cache.internal")


def test_collect_env_check_messages_empty_when_all_pass(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """全部检查通过时返回空列表。"""
    monkeypatch.setattr(env_checks, "check_database_connectivity", lambda: None)
    monkeypatch.setattr(env_checks, "check_cache_connectivity", lambda: None)
    monkeypatch.setattr(env_checks, "check_hostname_resolution", lambda _host: None)
    assert env_checks.collect_env_check_messages() == []


def test_collect_env_check_messages_reports_failures(monkeypatch: pytest.MonkeyPatch) -> None:
    """失败项应转换成带稳定 id 的 ERROR 级检查消息。"""
    monkeypatch.setattr(env_checks, "check_database_connectivity", lambda: "数据库连不上")
    monkeypatch.setattr(env_checks, "check_cache_connectivity", lambda: None)
    monkeypatch.setattr(env_checks, "check_hostname_resolution", lambda _host: None)
    messages = env_checks.collect_env_check_messages()
    assert [message.id for message in messages] == ["daily_suite.env.E001"]
    assert messages[0].level == ERROR
    assert "数据库连不上" in messages[0].msg
    assert messages[0].hint is not None


def test_run_env_checks_skips_when_debug_disabled(monkeypatch: pytest.MonkeyPatch) -> None:
    """DEBUG=False 时直接返回空列表且不执行任何真实检查。"""

    def _fail() -> list[CheckMessage]:
        msg = "DEBUG=False 时不应执行连通性检查"
        raise AssertionError(msg)

    monkeypatch.setattr(env_checks, "collect_env_check_messages", _fail)
    with override_settings(DEBUG=False):
        assert env_checks.run_env_checks() == []


def test_run_env_checks_runs_when_debug_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    """DEBUG=True 时执行检查（此处用 mock 让全部通过）。"""
    monkeypatch.setattr(env_checks, "check_database_connectivity", lambda: None)
    monkeypatch.setattr(env_checks, "check_cache_connectivity", lambda: None)
    monkeypatch.setattr(env_checks, "check_hostname_resolution", lambda _host: None)
    with override_settings(DEBUG=True):
        assert env_checks.run_env_checks(app_configs=None, databases={"default"}) == []
