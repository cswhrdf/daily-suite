"""OpenAPI 快照测试：确认代码生成的 schema 与受版本管理的快照逐字节一致。

前端类型生成与接口文档都以 ``docs/api/openapi.yaml`` 为事实来源，schema 一旦与
代码漂移就会静默失真，因此这里重新生成一次并与快照逐字节比较；失败时给出差异
片段与重新生成快照的命令。
"""

from __future__ import annotations

import difflib
from pathlib import Path

from django.core.management import call_command

# 快照位置：仓库根目录下的 docs/api/openapi.yaml（本文件位于 apps/backend/tests/）。
SNAPSHOT_PATH = Path(__file__).resolve().parents[3] / "docs" / "api" / "openapi.yaml"
# 失败信息里最多展示的差异行数：足够定位首个偏差，又不会淹没终端输出。
DIFF_LINE_LIMIT = 40


def test_openapi_schema_matches_snapshot(tmp_path: Path) -> None:
    """生成的 OpenAPI schema 必须与 ``docs/api/openapi.yaml`` 完全一致。"""
    generated_path = tmp_path / "openapi.yaml"
    call_command("spectacular", "--file", str(generated_path))

    generated = generated_path.read_text(encoding="utf-8")
    expected = SNAPSHOT_PATH.read_text(encoding="utf-8")
    diff_lines = list(
        difflib.unified_diff(
            expected.splitlines(keepends=True),
            generated.splitlines(keepends=True),
            fromfile="docs/api/openapi.yaml",
            tofile="当前生成的 schema",
        ),
    )
    message = (
        "OpenAPI schema 与快照不一致，请运行 "
        "`uv run python manage.py spectacular --file docs/api/openapi.yaml` "
        "更新快照并复查差异。\n差异片段：\n" + "".join(diff_lines[:DIFF_LINE_LIMIT])
    )
    assert not diff_lines, message
