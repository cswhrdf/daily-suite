"""``manage.py check_env`` 的测试：覆盖全部通过与存在失败两条路径。"""

from __future__ import annotations

import allure
import pytest
from django.core.checks import Error
from django.core.management import call_command
from django.core.management.base import CommandError

from toolkit.management.commands import check_env

pytestmark = [
    allure.epic("基础设施"),
    allure.feature("环境连通性自检"),
    allure.label("layer", "unit"),
    allure.severity(allure.severity_level.NORMAL),
]


def test_check_env_command_succeeds_when_all_checks_pass(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """全部通过时正常返回并把成功信息写到标准输出。"""
    monkeypatch.setattr(check_env, "collect_env_check_messages", list)
    call_command("check_env")
    captured = capsys.readouterr()
    assert "环境连通性检查全部通过" in captured.out


def test_check_env_command_raises_when_checks_fail(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """存在失败项时逐条打印到标准错误并抛出 CommandError。"""
    messages = [
        Error(msg="数据库连不上", hint="检查 .env 中的 POSTGRES_HOST", id="daily_suite.env.E001"),
        Error(msg="缓存连不上", id="daily_suite.env.E002"),
    ]
    monkeypatch.setattr(check_env, "collect_env_check_messages", lambda: messages)
    with pytest.raises(CommandError, match="环境连通性检查失败"):
        call_command("check_env")
    captured = capsys.readouterr()
    assert "daily_suite.env.E001" in captured.err
    assert "daily_suite.env.E002" in captured.err
    assert "提示：检查 .env 中的 POSTGRES_HOST" in captured.err
