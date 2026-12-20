"""Wiki 链接解析服务模块。

纯函数解析 Markdown 正文中的 wiki 链接，覆盖 L1–L4 语法：

* ``[[标题]]``、``[[标题|别名]]``、``[[标题#小节]]``：自己的笔记；
* ``[[@用户名/标题]]``（含别名、锚点组合）：跨用户公开笔记；
* ``![[标题]]`` / ``![[@用户名/标题]]``（含别名、锚点组合）：嵌入目标笔记；
* ``[[标题^块]]``（含跨用户、别名、锚点组合）：定位目标笔记内的块；
* ``[[文件夹/标题]]`` / ``[[@用户名/文件夹/标题]]``：按路径消歧同名标题。

解析规则与前端 ``utils/noteGraph.ts`` 保持一致：``|`` 取最末一个分隔显示文本，
``#`` 取首个分隔锚点（锚点可继续包含 ``#``，形如 ``base#N`` 的末尾序号由解析层按
「完整文本优先、未命中再按第 N 个同名小节」解析），``^`` 在锚点之前按「末尾未转义的
``^`` + 受限块 ID」分隔块引用，跨用户目标的 ``@`` 只允许出现在开头并按首个
``/`` 拆成用户名与标题；路径形式的 ``/`` 保留在标题中，由前端解析层决定按完整
标题还是按文件夹路径命中。用户名或标题为空时回退为普通标题链接。
本模块不感知数据库与视图，供 Markdown 索引提取与笔记接口复用。
"""

from __future__ import annotations

import re
from typing import Literal, NamedTuple

# 链接定位类型：``note`` 表示自己的笔记，``user`` 表示跨用户公开笔记。
WikilinkKind = Literal["note", "user"]
WIKILINK_KIND_NOTE: WikilinkKind = "note"
WIKILINK_KIND_USER: WikilinkKind = "user"

# 块 ID 的受限字符集，避免与 Markdown 上标、脚注等普通文本混淆。
_BLOCK_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]+$")


class ParsedWikilink(NamedTuple):
    """解析后的 wiki 链接字段集合。

    ``kind`` 区分自己的笔记与跨用户引用；``username`` 仅在跨用户时非空；
    ``title`` 是目标标题，``anchor`` 是可选的小节定位文本，``label`` 是最终
    显示文本（缺省时回填标题）；``block_id`` 是可选块 ID；``embed`` 标记
    外层是否带有 ``!`` 嵌入前缀。
    """

    kind: WikilinkKind
    username: str | None
    title: str
    anchor: str | None
    label: str
    block_id: str | None = None
    embed: bool = False


def _split_block_id(target: str) -> tuple[str, str | None]:
    r"""把目标段末尾的 ``^块 ID`` 拆出来，并把转义的 ``\^`` 还原为字面量。

    从右往左查找未转义的 ``^``：仅当其后缀符合受限块 ID 字符集且前缀非空时
    才认定为块引用；否则整段按普通标题处理。``\\^`` 作为转义写法在标题中
    还原为 ``^``。
    """
    for index in range(len(target) - 1, -1, -1):
        if target[index] != "^":
            continue
        if index > 0 and target[index - 1] == "\\":
            continue
        prefix = target[:index].strip()
        block_id = target[index + 1 :].strip()
        if prefix == "" or _BLOCK_ID_PATTERN.fullmatch(block_id) is None:
            continue
        return prefix.replace("\\^", "^"), block_id
    return target.replace("\\^", "^"), None


def parse_wikilink(raw: str, *, embed: bool = False) -> ParsedWikilink | None:
    """解析 ``[[...]]`` 内部原文，语法不合法时返回 ``None``。

    ``embed`` 由外层扫描器在检测到 ``![[`` 前缀时传入，仅影响返回字段。
    """
    trimmed = raw.strip()
    if trimmed == "" or any(char in trimmed for char in "[]\n"):
        return None
    separator = trimmed.rfind("|")
    if separator == -1:
        target_with_anchor = trimmed
        raw_label = ""
    else:
        target_with_anchor = trimmed[:separator].strip()
        raw_label = trimmed[separator + 1 :].strip()
    if target_with_anchor == "":
        return None
    hash_index = target_with_anchor.find("#")
    if hash_index == -1:
        target_with_block = target_with_anchor
        raw_anchor = ""
    else:
        target_with_block = target_with_anchor[:hash_index].strip()
        raw_anchor = target_with_anchor[hash_index + 1 :].strip()
    if target_with_block == "":
        return None
    target, block_id = _split_block_id(target_with_block)
    anchor = raw_anchor or None
    if target.startswith("@"):
        slash = target.find("/")
        if slash != -1:
            username = target[1:slash].strip()
            title = target[slash + 1 :].strip()
            if username != "" and title != "":
                return ParsedWikilink(
                    WIKILINK_KIND_USER,
                    username,
                    title,
                    anchor,
                    raw_label or title,
                    block_id,
                    embed,
                )
    return ParsedWikilink(
        WIKILINK_KIND_NOTE,
        None,
        target,
        anchor,
        raw_label or target,
        block_id,
        embed,
    )


def format_wikilink_plain_text(raw: str) -> str | None:
    """把 ``[[...]]`` 内部原文转为用于搜索索引的纯文本。

    跨用户链接保留用户名与标题，别名不同于标题时追加显示文本；块 ID 不进入
    索引，只保留目标标题与用户名；语法不合法时返回 ``None``，由调用方原样
    保留原文。
    """
    parsed = parse_wikilink(raw)
    if parsed is None:
        return None
    base = parsed.title if parsed.username is None else f"{parsed.username} {parsed.title}"
    if parsed.label == parsed.title:
        return base
    return f"{base} {parsed.label}"


def extract_wikilinks(markdown: str) -> list[ParsedWikilink]:
    """按出现顺序提取 Markdown 文本中的全部合法 wiki 链接。

    扫描规则与前端 ``extractWikilinks`` 一致：未闭合的 ``[[`` 终止扫描，非法
    片段跳过并继续向后查找；``[[`` 紧邻前缀 ``!`` 时标记为嵌入链接。
    """
    matches: list[ParsedWikilink] = []
    cursor = 0
    while cursor < len(markdown):
        open_index = markdown.find("[[", cursor)
        if open_index == -1:
            break
        close_index = markdown.find("]]", open_index + 2)
        if close_index == -1:
            break
        embed = open_index > 0 and markdown[open_index - 1] == "!"
        parsed = parse_wikilink(markdown[open_index + 2 : close_index], embed=embed)
        if parsed is not None:
            matches.append(parsed)
        cursor = close_index + 2
    return matches
