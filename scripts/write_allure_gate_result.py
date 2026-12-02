#!/usr/bin/env python3
"""把 CI 门禁结果（覆盖率、依赖审计等）写成一条 Allure 结果，并把原始报告作为附件聚合进结果目录。

背景：覆盖率与依赖审计不是测试用例，各自的工具不会产出 Allure 结果。为了让报告里也能
看到「门禁是否通过」以及原始 JSON/文本报告，CI 在各门禁步骤之后调用本脚本，
生成一个 ``framework=gate`` 的结果文件（``*-result.json``），附件复制进同一结果目录。
之后 ``scripts/relabel-allure-results.mjs`` 会按 ``framework=gate`` 把顶层分类重写为
「质量门禁」，与后端 / 前端单测 / 前端 E2E 并列。

与 ``scripts/write-allure-gate-result.mjs`` 语义一致，供 Python 侧（pytest）调用。

用法：
    python scripts/write_allure_gate_result.py <name> <status> <resultsDir> <attachFile> [<attachFile>...]

- ``name``：门禁用例名，如「后端覆盖率（pytest）」；
- ``status``：``passed`` / ``failed``，也接受退出码（``0`` 视为通过，非 0 视为失败）；
- ``resultsDir``：Allure 结果目录，不存在会自动创建；
- ``attachFile``：要附上的原始报告文件，可多个；文件不存在时跳过并打印警告。

layer / severity 按 name 推断：名称含「审计」或 audit 视为安全门禁
（``security`` + ``critical``），其余按单测门禁（``unit`` + ``normal``）。
也可用环境变量 ``ALLURE_GATE_LAYER`` / ``ALLURE_GATE_SEVERITY`` 显式覆盖。

描述生成：附件按文件名识别，``coverage.json``（pytest-cov ``--cov-report=json``）
会转成 Markdown 写入结果的 ``description``；其他附件或解析失败时不生成描述，
行为与旧版一致。

脚本零依赖，只用 Python 标准库。
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import shutil
import sys
import time
import uuid
from pathlib import Path

logger = logging.getLogger(__name__)

# 门禁结果固定顶层分类，与 relabel 脚本的映射保持一致。
TOP_LEVEL = "质量门禁"

USAGE = (
    "用法：python scripts/write_allure_gate_result.py "
    "<name> <status> <resultsDir> <attachFile> [<attachFile>...]"
)


def normalize_status(raw: str) -> str:
    """把 CLI 传入的状态归一为 Allure 的 ``passed`` / ``failed``。

    :param raw: 原始状态文本（可为退出码）。
    :returns: 归一后的状态。
    :raises ValueError: 无法识别时抛出，由调用方转为用法错误。
    """
    value = raw.strip().lower()
    if value in {"passed", "pass", "success", "ok"}:
        return "passed"
    if value in {"failed", "fail", "error", "broken"}:
        return "failed"
    if value.isdigit():
        return "passed" if int(value) == 0 else "failed"
    msg = f"无法识别的状态「{raw}」，请传 passed / failed 或退出码"
    raise ValueError(msg)


def stable_hash(name: str) -> str:
    """用名称做稳定哈希，保证同一门禁跨运行可趋势化。

    :param name: 门禁用例名。
    :returns: md5 十六进制摘要。
    """
    return hashlib.md5(name.encode("utf-8"), usedforsecurity=False).hexdigest()


def resolve_layer(name: str) -> str:
    """按门禁名称推断 layer，可用环境变量覆盖。

    :param name: 门禁用例名。
    :returns: Allure layer 值。
    """
    override = os.environ.get("ALLURE_GATE_LAYER")
    if override:
        return override
    return "security" if ("审计" in name or "audit" in name.lower()) else "unit"


def resolve_severity(name: str) -> str:
    """按门禁名称推断 severity，可用环境变量覆盖。

    :param name: 门禁用例名。
    :returns: Allure severity 值。
    """
    override = os.environ.get("ALLURE_GATE_SEVERITY")
    if override:
        return override
    return "critical" if ("审计" in name or "audit" in name.lower()) else "normal"


def guess_mime_type(path: Path) -> str:
    """按扩展名推断附件 MIME 类型。

    :param path: 附件路径。
    :returns: MIME 类型。
    """
    return "application/json" if path.suffix.lower() == ".json" else "text/plain"


def attach_file(source: Path, results_dir: Path) -> dict[str, str] | None:
    """把附件复制进结果目录并生成 Allure attachment 描述。

    :param source: 原始附件路径。
    :param results_dir: 结果目录绝对路径。
    :returns: 复制成功返回 attachment 字典，源文件缺失返回 ``None``。
    """
    if not source.is_file():
        print(f"警告：附件不存在，已跳过：{source}", file=sys.stderr)
        return None
    copied_name = f"{uuid.uuid4()}-{source.name}"
    shutil.copyfile(source, results_dir / copied_name)
    return {
        "name": source.name,
        "source": copied_name,
        "type": guess_mime_type(source),
    }


def _format_percent(value: float) -> str:
    """把比例格式化为百分比文本，去掉无意义的小数尾零。

    :param value: 百分比数值（0-100）。
    :returns: 形如 ``100%`` 或 ``99.5%`` 的文本。
    """
    text = f"{value:.2f}".rstrip("0").rstrip(".")
    return f"{text}%"


def _ratio_percent(covered: int, total: int) -> str:
    """按覆盖数 / 总数计算百分比文本，总数为 0 时返回占位符。

    :param covered: 已覆盖数量。
    :param total: 总数量。
    :returns: 百分比文本，或 ``—``。
    """
    if total <= 0:
        return "—"
    return _format_percent(covered * 100 / total)


def describe_coverage_json(data: object, status: str) -> str:
    """把 pytest-cov 的 ``coverage.json`` 转成 Markdown 描述。

    :param data: 解析后的 ``coverage.json`` 内容。
    :param status: 门禁状态（``passed`` / ``failed``）。
    :returns: Markdown 描述。
    :raises TypeError: 结构不符或字段类型不对时抛出，由调用方静默跳过。
    """
    totals = data.get("totals") if isinstance(data, dict) else None
    if not isinstance(totals, dict):
        msg = "缺少 totals 字段或类型不符"
        raise TypeError(msg)

    fields = ("covered_lines", "num_statements", "covered_branches", "num_branches")
    values: dict[str, int] = {}
    for field in fields:
        value = totals.get(field)
        if not isinstance(value, int):
            msg = f"totals.{field} 缺失或不是整数"
            raise TypeError(msg)
        values[field] = value

    lines = "| 行 | {covered} | {total} | {pct} |".format(
        covered=values["covered_lines"],
        total=values["num_statements"],
        pct=_ratio_percent(values["covered_lines"], values["num_statements"]),
    )
    branches = "| 分支 | {covered} | {total} | {pct} |".format(
        covered=values["covered_branches"],
        total=values["num_branches"],
        pct=_ratio_percent(values["covered_branches"], values["num_branches"]),
    )

    conclusion = "覆盖率门槛 100%，含分支" if status == "passed" else "覆盖率未达门槛"
    mark = "✅ 通过" if status == "passed" else "❌ 未通过"
    return "\n".join(
        [
            f"**结论**：{mark}（{conclusion}）",
            "",
            "| 指标 | 覆盖 | 总数 | 比例 |",
            "| --- | --- | --- | --- |",
            lines,
            branches,
        ]
    )


# 附件文件名 → 描述生成函数。未登记的文件名不生成描述。
ATTACHMENT_DESCRIBERS = {
    "coverage.json": describe_coverage_json,
}


def build_description(
    attachments: list[dict[str, str]], results_dir: Path, status: str
) -> str | None:
    """依次尝试识别附件并生成 Markdown 描述。

    只按附件文件名（basename）判断类型，解析失败时打印 debug 提示并继续尝试下一个附件，
    全部失败或无匹配附件时返回 ``None``（结果里不写 ``description``）。

    :param attachments: 已复制的附件列表。
    :param results_dir: 结果目录绝对路径。
    :param status: 门禁状态。
    :returns: 生成的 Markdown 描述，无法生成时为 ``None``。
    """
    for attachment in attachments:
        describer = ATTACHMENT_DESCRIBERS.get(Path(attachment["name"]).name)
        if describer is None:
            continue
        try:
            raw = (results_dir / attachment["source"]).read_text(encoding="utf-8")
            text = describer(json.loads(raw), status)
        except (OSError, TypeError, ValueError) as error:
            logger.debug("跳过附件描述生成：%s（%s）", attachment["name"], error)
            continue
        if text:
            return text
    return None


def main(argv: list[str]) -> int:
    """主流程：解析参数 → 复制附件 → 写结果 JSON。

    :param argv: 去掉脚本名后的命令行参数。
    :returns: 进程退出码（0 成功，1 用法错误）。
    """
    if len(argv) < 3:
        print(USAGE, file=sys.stderr)
        return 1

    name, raw_status, results_dir_arg, *attach_files = argv
    try:
        status = normalize_status(raw_status)
    except ValueError as error:
        print(str(error), file=sys.stderr)
        print(USAGE, file=sys.stderr)
        return 1

    results_dir = Path(results_dir_arg).resolve()
    results_dir.mkdir(parents=True, exist_ok=True)

    attachments = [
        attachment
        for attachment in (
            attach_file(Path(item).resolve(), results_dir) for item in attach_files
        )
        if attachment is not None
    ]

    now = int(time.time() * 1000)
    digest = stable_hash(name)
    description = build_description(attachments, results_dir, status)
    result = {
        "uuid": str(uuid.uuid4()),
        "name": name,
        "status": status,
        "stage": "finished",
        "start": now,
        "stop": now,
        "fullName": f"{TOP_LEVEL}/{name}",
        "testCaseId": digest,
        "historyId": digest,
        "labels": [
            {"name": "framework", "value": "gate"},
            {"name": "epic", "value": "基础设施"},
            {"name": "feature", "value": "CI 门禁"},
            {"name": "layer", "value": resolve_layer(name)},
            {"name": "severity", "value": resolve_severity(name)},
            {"name": "parentSuite", "value": TOP_LEVEL},
            {"name": "package", "value": TOP_LEVEL},
            {"name": "suite", "value": name},
        ],
        "titlePath": [TOP_LEVEL, name],
        "attachments": attachments,
    }
    if description:
        result["description"] = description

    file = results_dir / f"{result['uuid']}-result.json"
    file.write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    print(f"已写入门禁结果：{file}")
    print(f"  name={name} status={status} 附件={len(attachments)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
