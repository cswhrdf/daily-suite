"""Markdown 索引提取与 HTML 清洗的服务模块。

笔记保存时由服务端做两件事，二者都不接数据库、可独立测试：

* :func:`extract_plain_text` —— 用 markdown-it-py 解析 Markdown 源，抽取用于搜索
  索引的纯文本；启用 ``dollarmath`` 后 ``$...$`` / ``$$...$$`` 公式的源码也会
  进入索引，用户按公式内容也能搜到笔记；正文里的 ``[[标题]]`` / ``[[标题|别名]]``
  会去掉语法标记，保留标题与别名（不同时）。
* :func:`sanitize_html` —— 用 nh3 对 Markdown 内嵌的 HTML 片段做白名单清洗，
  丢弃脚本、事件属性与内联样式，仅放行受控的结构标签与 class 白名单。

后续的笔记序列化器会在 ``create``/``update`` 时调用这两个函数：先把
``content_text`` 设为 ``extract_plain_text(content_md)``，再对 ``content_md``
中的 HTML 片段调用 ``sanitize_html`` 后落库。本模块不感知模型，也不导入序列化器。
"""

from __future__ import annotations

import html
import re
from typing import TYPE_CHECKING

import nh3
from markdown_it import MarkdownIt
from mdit_py_plugins.dollarmath import dollarmath_plugin

if TYPE_CHECKING:
    from markdown_it.token import Token

# 解析器无内部可变状态，模块级复用即可；``dollarmath`` 让公式以
# ``math_inline``/``math_block`` token 进入解析结果。
_PARSER = MarkdownIt().use(dollarmath_plugin)

# 整块文本型 token：代码块与独立公式块的 ``content`` 就是源码本身。
_BLOCK_TEXT_TOKEN_TYPES = frozenset({"fence", "code_block", "math_block"})

# 行内文本型 token：``image`` 的 ``content`` 是替代文本，同样值得进入索引；
# ``text`` 单独处理以便解析 wiki 链接语法。
_INLINE_TEXT_TOKEN_TYPES = frozenset({"code_inline", "math_inline", "image"})

# 受控结构标签：只放行笔记渲染需要的语义标签，不包含 iframe、script 等。
ALLOWED_HTML_TAGS = frozenset(
    {
        "a",
        "blockquote",
        "br",
        "code",
        "del",
        "div",
        "em",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "hr",
        "img",
        "li",
        "ol",
        "p",
        "pre",
        "s",
        "span",
        "strong",
        "sub",
        "sup",
        "table",
        "tbody",
        "td",
        "th",
        "thead",
        "tr",
        "ul",
    }
)

# 逐标签放行的属性；刻意不含 ``style`` 与任何 ``on*`` 事件属性。
ALLOWED_HTML_ATTRIBUTES: dict[str, frozenset[str]] = {
    "a": frozenset({"href", "title"}),
    "img": frozenset({"alt", "src", "title"}),
    "td": frozenset({"colspan", "rowspan"}),
    "th": frozenset({"colspan", "rowspan"}),
}

# class 白名单：只保留公式渲染与代码高亮需要的受控类名。
ALLOWED_HTML_CLASSES: dict[str, frozenset[str]] = {
    "span": frozenset({"katex", "katex-display", "math", "math-block", "math-inline"}),
    "code": frozenset(
        {
            "language-bash",
            "language-javascript",
            "language-json",
            "language-markdown",
            "language-python",
            "language-text",
            "language-typescript",
        }
    ),
}

# 仅允许常规跳转与邮件链接，``javascript:`` 等危险协议会被直接移除。
_ALLOWED_URL_SCHEMES = frozenset({"http", "https", "mailto"})

# 连同内容一起丢弃的标签，避免脚本源码残留在输出里。
_CLEAN_CONTENT_TAGS = frozenset({"script", "style"})

# 匹配任意 HTML 标签，用于把片段还原成纯文本。
_HTML_TAG_PATTERN = re.compile(r"<[^>]+>")


def _extract_text_from_html(fragment: str) -> str:
    """把一段 HTML 片段还原成用于搜索索引的纯文本。

    先把标签替换为空白，使 ``<br>`` 或相邻块级标签成为分隔符、避免前后文本粘连；
    再用 :func:`html.unescape` 解码 ``&amp;`` 这类实体，最后压缩连续空白并去掉
    首尾空白。
    """
    without_tags = _HTML_TAG_PATTERN.sub(" ", fragment)
    unescaped = html.unescape(without_tags)
    return " ".join(unescaped.split())


def _format_wikilink(raw: str) -> str | None:
    """把 ``[[...]]`` 内部原文转为搜索文本；语法不合法时返回 ``None``。"""
    trimmed = raw.strip()
    if trimmed == "" or any(char in trimmed for char in "[]\n"):
        return None
    separator = trimmed.rfind("|")
    if separator == -1:
        return trimmed
    title = trimmed[:separator].strip()
    if title == "":
        return None
    label = trimmed[separator + 1 :].strip()
    if label in ("", title):
        return title
    return f"{title} {label}"


def _extract_wikilink_text(text: str) -> str:
    """把普通文本中的 ``[[标题]]`` / ``[[标题|别名]]`` 转换为可搜索文本。

    只替换完整且合法的链接；未闭合或语法不合法片段原样保留，扫描规则与前端
    ``extractWikilinks`` 保持一致。
    """
    parts: list[str] = []
    cursor = 0
    while cursor < len(text):
        open_index = text.find("[[", cursor)
        if open_index == -1:
            parts.append(text[cursor:])
            break
        close_index = text.find("]]", open_index + 2)
        if close_index == -1:
            parts.append(text[cursor:])
            break
        parts.append(text[cursor:open_index])
        parsed = _format_wikilink(text[open_index + 2 : close_index])
        if parsed is None:
            parts.append(text[open_index : close_index + 2])
        else:
            parts.append(parsed)
        cursor = close_index + 2
    return "".join(parts)


def _extract_inline_text(children: list[Token] | None) -> str:
    """拼接 inline token 的子 token 文本。

    普通文本先解析并剥离 wiki 链接语法；行内代码、公式与图片替代文本直接取
    ``content``；``html_inline`` 先经 :func:`sanitize_html` 清洗，再去标签与解码实体。
    """
    parts: list[str] = []
    for child in children or []:
        if child.type == "text":
            parts.append(_extract_wikilink_text(child.content))
        elif child.type in _INLINE_TEXT_TOKEN_TYPES:
            parts.append(child.content)
        elif child.type == "html_inline":
            parts.append(_extract_text_from_html(sanitize_html(child.content)))
    return "".join(parts).strip()


def extract_plain_text(markdown_source: str) -> str:
    """从 Markdown 源抽取用于搜索索引的纯文本。

    普通文本、行内代码、图片替代文本以及公式源码都会被保留；wiki 链接会去掉
    ``[[`` / ``]]`` 语法标记并保留标题与别名；结构标记、链接地址不进入索引。
    内嵌 HTML 会先经 :func:`sanitize_html` 清洗、再去标签与解码实体，
    因此危险标签连同内容被剔除，但同一行 HTML 块尾部的正文仍会进入索引。各文本块
    之间用换行分隔，既保留块边界，又不会在中文正文里插入多余空格。
    """
    blocks: list[str] = []
    for token in _PARSER.parse(markdown_source):
        if token.type in _BLOCK_TEXT_TOKEN_TYPES:
            content = token.content.strip()
            if content:
                blocks.append(content)
        elif token.type == "html_block":
            block_text = _extract_text_from_html(sanitize_html(token.content))
            if block_text:
                blocks.append(block_text)
        elif token.type == "inline":
            inline_text = _extract_inline_text(token.children)
            if inline_text:
                blocks.append(inline_text)
    return "\n".join(blocks)


def sanitize_html(fragment: str) -> str:
    """按白名单清洗一段 HTML 片段，返回可安全落库/渲染的 HTML。

    只保留 :data:`ALLOWED_HTML_TAGS` 中的结构标签及其
    :data:`ALLOWED_HTML_ATTRIBUTES` 白名单属性；``<script>``、``<style>`` 连内容
    一起丢弃，``<iframe>`` 等未登记标签仅去掉标签、``on*`` 与 ``style`` 属性被移除，
    ``class`` 只保留 :data:`ALLOWED_HTML_CLASSES` 列出的受控类名。
    """
    return nh3.clean(
        fragment,
        tags=set(ALLOWED_HTML_TAGS),
        attributes={tag: set(attributes) for tag, attributes in ALLOWED_HTML_ATTRIBUTES.items()},
        allowed_classes={tag: set(classes) for tag, classes in ALLOWED_HTML_CLASSES.items()},
        clean_content_tags=set(_CLEAN_CONTENT_TAGS),
        url_schemes=set(_ALLOWED_URL_SCHEMES),
    )
