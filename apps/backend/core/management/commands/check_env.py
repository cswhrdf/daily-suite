"""``manage.py check_env``：强制检查数据库、缓存与主机名解析的连通性。"""

from __future__ import annotations

from django.core.management.base import BaseCommand, CommandError

from config.env_checks import collect_env_check_messages


class Command(BaseCommand):
    """在 CI 或本地手动执行环境连通性自检的 management command。"""

    help = "检查数据库、缓存与主机名解析等环境连通性。"

    # 命令自身就是一次连通性检查，无需再跑一遍 system check：
    # 显式置空可避免 dev 环境（DEBUG=True）下重复连接外部服务，
    # 也让失败统一走 CommandError 而不是 SystemCheckError。
    requires_system_checks: tuple[str, ...] = ()

    def handle(self, *args: object, **options: object) -> None:  # noqa: ARG002 - 需匹配父类签名
        """执行检查；任一项失败时逐条打印并抛出 CommandError。"""
        messages = collect_env_check_messages()
        if not messages:
            self.stdout.write(self.style.SUCCESS("环境连通性检查全部通过。"))
            return
        for message in messages:
            self.stderr.write(self.style.ERROR(f"[{message.id}] {message.msg}"))
            if message.hint:
                self.stderr.write(self.style.ERROR(f"提示：{message.hint}"))
        summary = f"环境连通性检查失败，共 {len(messages)} 项，详见上方输出。"
        raise CommandError(summary)
