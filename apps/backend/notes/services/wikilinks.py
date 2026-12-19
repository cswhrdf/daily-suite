"""Wiki 链接解析服务模块。

纯函数解析 Markdown 正文中的 wiki 链接，兼容四类语法：

* ``[[标题]]``：自己的笔记；
* ``[[标题|别名]]``：自己的笔记并指定显示文本；
* ``[[标题#小节]]``：自己的笔记并定位到 Markdown 标题小节；
* ``[[@用户名/标题]]``：跨用户定位他人的公开笔记；
* ``[[@用户名/标题#小节|别名]]``：跨用户定位并指定显示文本或小节。

解析规则与前端 ``utils/noteGraph.ts`` 保持一致：``|`` 取最末一个分隔显示文本，
``#`` 取首个分隔锚点（锚点可继续包含 ``#``），跨用户目标的 ``@`` 只允许出现在
开头，按首个 ``/`` 拆成用户名与标题；用户名或标题为空时回退为普通标题链接。
本模块不感知数据库与视图，供 Markdown 索引提取与笔记接口复用。
"""

from __future__ import annotations

from typing import Literal, NamedTuple

# 链接定位类型：``note`` 表示自己的笔记，``user`` 表示跨用户公开笔记。
WikilinkKind = Literal["note", "user"]
WIKILINK_KIND_NOTE: WikilinkKind = "note"
WIKILINK_KIND_USER: WikilinkKind = "user"


class ParsedWikilink(NamedTuple):
    """解析后的 wiki 链接五元组。

    ``kind`` 区分自己的笔记与跨用户引用；``username`` 仅在跨用户时非空；
    ``title`` 是目标标题，``anchor`` 是可选的小节定位文本，``label`` 是最终
    显示文本（缺省时回填标题）。
    """

    kind: WikilinkKind
    username: str | None
    title: str
    anchor: str | None
    label: str


def parse_wikilink(raw: str) -> ParsedWikilink | None:
    """解析 ``[[...]]`` 内部原文，语法不合法时返回 ``None``。"""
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
        target = target_with_anchor
        raw_anchor = ""
    else:
        target = target_with_anchor[:hash_index].strip()
        raw_anchor = target_with_anchor[hash_index + 1 :].strip()
    if target == "":
        return None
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
                )
    return ParsedWikilink(WIKILINK_KIND_NOTE, None, target, anchor, raw_label or target)


def format_wikilink_plain_text(raw: str) -> str | None:
    """把 ``[[...]]`` 内部原文转为用于搜索索引的纯文本。

    跨用户链接保留用户名与标题，别名不同于标题时追加显示文本；语法不合法时
    返回 ``None``，由调用方原样保留原文。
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
    片段跳过并继续向后查找。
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
        parsed = parse_wikilink(markdown[open_index + 2 : close_index])
        if parsed is not None:
            matches.append(parsed)
        cursor = close_index + 2
    return matches
